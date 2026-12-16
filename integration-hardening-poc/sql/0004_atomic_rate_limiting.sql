-- 0004_atomic_rate_limiting.sql
-- ربط كل محاولة تسجيل دخول بمعرّف حجز فريد (reservation_id) داخل جدول app_login_reservations،
-- بحيث تمر دورة حياة كل حجز بانتقال وحيد فقط من 'active' إلى 'failed' أو 'succeeded'،
-- مع أقفال pg_advisory_xact_lock مرتبة تصاعدياً لمنع Deadlocks والحفاظ على الحجز الذري قبل scrypt.

ALTER TABLE public.app_login_rate_limits
  ADD COLUMN IF NOT EXISTS active_reservations integer NOT NULL DEFAULT 0;--> statement-breakpoint

ALTER TABLE public.app_login_rate_limits DROP CONSTRAINT IF EXISTS chk_app_login_rate_limits_non_negative;--> statement-breakpoint
ALTER TABLE public.app_login_rate_limits
  ADD CONSTRAINT chk_app_login_rate_limits_non_negative
  CHECK (failure_count >= 0 AND active_reservations >= 0);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS public.app_login_reservations (
  "reservation_id" text PRIMARY KEY NOT NULL,
  "email_key" text NOT NULL,
  "ip_key" text NOT NULL,
  "status" text NOT NULL CHECK ("status" IN ('active', 'failed', 'succeeded')),
  "email_window_started_at" timestamptz NOT NULL,
  "ip_window_started_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL,
  "finalized_at" timestamptz
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_app_login_reservations_email_status"
  ON public.app_login_reservations USING btree ("email_key", "status");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_app_login_reservations_ip_status"
  ON public.app_login_reservations USING btree ("ip_key", "status");--> statement-breakpoint

REVOKE ALL ON TABLE public.app_login_reservations FROM PUBLIC, school_app_runtime;--> statement-breakpoint

DROP FUNCTION IF EXISTS public.app_check_login_rate_limit(text, timestamptz, bigint);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_record_login_failure(text, timestamptz, bigint, integer, bigint);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_consume_login_attempt(text, text, timestamptz, bigint, integer, integer, bigint);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_consume_login_attempt(text, text, timestamptz, bigint, integer, integer, bigint, text);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_complete_login_failure(text, text, timestamptz, bigint, integer, integer, bigint);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_complete_login_failure(text, timestamptz, bigint, integer, integer, bigint);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_release_login_success(text, text, timestamptz);--> statement-breakpoint
DROP FUNCTION IF EXISTS public.app_release_login_success(text, timestamptz);--> statement-breakpoint

-- 1) حجز مقعد نشط ذرياً وإصدار reservation_id فريد قبل البحث عن المستخدم أو تنفيذ scrypt
CREATE OR REPLACE FUNCTION public.app_consume_login_attempt(
  p_email_key text,
  p_ip_key text,
  p_now timestamptz,
  p_window_ms bigint,
  p_max_email_attempts integer,
  p_max_ip_attempts integer,
  p_lockout_ms bigint,
  p_reservation_id text DEFAULT NULL
)
RETURNS TABLE (
  allowed boolean,
  reservation_id text,
  retry_after_seconds integer,
  blocked_by text,
  email_count integer,
  ip_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lock_a bigint := pg_catalog.hashtextextended(p_email_key, 0);
  v_lock_b bigint := pg_catalog.hashtextextended(p_ip_key, 0);
  v_window_cutoff timestamptz := p_now - (p_window_ms * interval '1 millisecond');
  v_res_id text := COALESCE(NULLIF(pg_catalog.btrim(p_reservation_id), ''), pg_catalog.gen_random_uuid()::text);

  v_email_row public.app_login_rate_limits%ROWTYPE;
  v_email_locked boolean := false;
  v_email_retry integer := 0;
  v_email_curr integer := 0;
  v_email_active integer := 0;
  v_email_window timestamptz := p_now;

  v_ip_row public.app_login_rate_limits%ROWTYPE;
  v_ip_locked boolean := false;
  v_ip_retry integer := 0;
  v_ip_curr integer := 0;
  v_ip_active integer := 0;
  v_ip_window timestamptz := p_now;
BEGIN
  IF p_max_email_attempts < 1 OR p_max_ip_attempts < 1 THEN
    RAISE EXCEPTION 'Rate limit thresholds must be positive integers' USING ERRCODE = '22023';
  END IF;

  -- اكتساب الأقفال بترتيب تصاعدي ثابت يمنع حدوث Deadlock مهما اختلف ترتيب تداخل الطلبات
  IF v_lock_a <= v_lock_b THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
    IF v_lock_b <> v_lock_a THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    END IF;
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
  END IF;

  SELECT * INTO v_email_row
  FROM public.app_login_rate_limits
  WHERE rate_key = p_email_key;

  IF FOUND THEN
    v_email_active := GREATEST(0, v_email_row.active_reservations);
    IF v_email_row.locked_until IS NOT NULL AND v_email_row.locked_until > p_now THEN
      v_email_locked := true;
      v_email_curr := v_email_row.failure_count;
      v_email_retry := GREATEST(1, pg_catalog.ceil(pg_catalog.date_part('epoch', v_email_row.locked_until - p_now))::integer);
    ELSIF v_email_row.window_started_at <= v_window_cutoff
       OR (v_email_row.locked_until IS NOT NULL AND v_email_row.locked_until <= p_now) THEN
      v_email_curr := 0;
      v_email_window := p_now;
      IF v_email_active >= p_max_email_attempts THEN
        v_email_locked := true;
        v_email_retry := GREATEST(1, pg_catalog.ceil(p_lockout_ms / 1000.0)::integer);
      END IF;
    ELSE
      v_email_curr := v_email_row.failure_count;
      v_email_window := v_email_row.window_started_at;
      IF (v_email_curr + v_email_active) >= p_max_email_attempts THEN
        v_email_locked := true;
        v_email_retry := GREATEST(1, pg_catalog.ceil(p_lockout_ms / 1000.0)::integer);
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_ip_row
  FROM public.app_login_rate_limits
  WHERE rate_key = p_ip_key;

  IF FOUND THEN
    v_ip_active := GREATEST(0, v_ip_row.active_reservations);
    IF v_ip_row.locked_until IS NOT NULL AND v_ip_row.locked_until > p_now THEN
      v_ip_locked := true;
      v_ip_curr := v_ip_row.failure_count;
      v_ip_retry := GREATEST(1, pg_catalog.ceil(pg_catalog.date_part('epoch', v_ip_row.locked_until - p_now))::integer);
    ELSIF v_ip_row.window_started_at <= v_window_cutoff
       OR (v_ip_row.locked_until IS NOT NULL AND v_ip_row.locked_until <= p_now) THEN
      v_ip_curr := 0;
      v_ip_window := p_now;
      IF v_ip_active >= p_max_ip_attempts THEN
        v_ip_locked := true;
        v_ip_retry := GREATEST(1, pg_catalog.ceil(p_lockout_ms / 1000.0)::integer);
      END IF;
    ELSE
      v_ip_curr := v_ip_row.failure_count;
      v_ip_window := v_ip_row.window_started_at;
      IF (v_ip_curr + v_ip_active) >= p_max_ip_attempts THEN
        v_ip_locked := true;
        v_ip_retry := GREATEST(1, pg_catalog.ceil(p_lockout_ms / 1000.0)::integer);
      END IF;
    END IF;
  END IF;

  IF v_email_locked OR v_ip_locked THEN
    RETURN QUERY SELECT
      false,
      NULL::text,
      GREATEST(v_email_retry, v_ip_retry, 1),
      CASE
        WHEN v_email_locked AND v_ip_locked THEN 'email_and_ip'
        WHEN v_email_locked THEN 'email'
        ELSE 'ip'
      END,
      v_email_curr + v_email_active,
      v_ip_curr + v_ip_active;
    RETURN;
  END IF;

  INSERT INTO public.app_login_reservations (
    reservation_id, email_key, ip_key, status,
    email_window_started_at, ip_window_started_at, created_at, finalized_at
  ) VALUES (
    v_res_id, p_email_key, p_ip_key, 'active',
    v_email_window, v_ip_window, p_now, NULL
  );

  INSERT INTO public.app_login_rate_limits (
    rate_key, failure_count, active_reservations, window_started_at, locked_until, updated_at
  ) VALUES (
    p_email_key, v_email_curr, v_email_active + 1, v_email_window, NULL, p_now
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    failure_count = EXCLUDED.failure_count,
    active_reservations = EXCLUDED.active_reservations,
    window_started_at = EXCLUDED.window_started_at,
    locked_until = EXCLUDED.locked_until,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.app_login_rate_limits (
    rate_key, failure_count, active_reservations, window_started_at, locked_until, updated_at
  ) VALUES (
    p_ip_key, v_ip_curr, v_ip_active + 1, v_ip_window, NULL, p_now
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    failure_count = EXCLUDED.failure_count,
    active_reservations = EXCLUDED.active_reservations,
    window_started_at = EXCLUDED.window_started_at,
    locked_until = EXCLUDED.locked_until,
    updated_at = EXCLUDED.updated_at;

  RETURN QUERY SELECT
    true,
    v_res_id,
    0,
    'none'::text,
    v_email_curr + v_email_active + 1,
    v_ip_curr + v_ip_active + 1;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_consume_login_attempt(text, text, timestamptz, bigint, integer, integer, bigint, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_consume_login_attempt(text, text, timestamptz, bigint, integer, integer, bigint, text) TO school_app_runtime;--> statement-breakpoint

-- 2) إتمام الفشل مرة واحدة فقط بالتحقق من هوية الحجز وحالته ('active' -> 'failed')
CREATE OR REPLACE FUNCTION public.app_complete_login_failure(
  p_reservation_id text,
  p_now timestamptz,
  p_window_ms bigint,
  p_max_email_attempts integer,
  p_max_ip_attempts integer,
  p_lockout_ms bigint
)
RETURNS TABLE (
  applied boolean,
  reservation_status text,
  email_failures integer,
  ip_failures integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_res public.app_login_reservations%ROWTYPE;
  v_lock_a bigint;
  v_lock_b bigint;
  v_window_cutoff timestamptz := p_now - (p_window_ms * interval '1 millisecond');
  v_lockout_interval interval := (p_lockout_ms * interval '1 millisecond');

  v_email_row public.app_login_rate_limits%ROWTYPE;
  v_email_fail_next integer := 1;
  v_email_active_next integer := 0;
  v_email_window timestamptz := p_now;
  v_email_locked_until timestamptz := NULL;

  v_ip_row public.app_login_rate_limits%ROWTYPE;
  v_ip_fail_next integer := 1;
  v_ip_active_next integer := 0;
  v_ip_window timestamptz := p_now;
  v_ip_locked_until timestamptz := NULL;
BEGIN
  IF p_reservation_id IS NULL OR pg_catalog.btrim(p_reservation_id) = '' THEN
    RETURN QUERY SELECT false, 'missing'::text, 0, 0;
    RETURN;
  END IF;

  SELECT * INTO v_res
  FROM public.app_login_reservations
  WHERE reservation_id = p_reservation_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'missing'::text, 0, 0;
    RETURN;
  END IF;

  v_lock_a := pg_catalog.hashtextextended(v_res.email_key, 0);
  v_lock_b := pg_catalog.hashtextextended(v_res.ip_key, 0);

  IF v_lock_a <= v_lock_b THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
    IF v_lock_b <> v_lock_a THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    END IF;
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
  END IF;

  -- انتقال ذري وحيد للحجز: لا ينجح إلا إذا كانت حالته ما زالت 'active'
  UPDATE public.app_login_reservations
  SET
    status = 'failed',
    finalized_at = p_now
  WHERE reservation_id = p_reservation_id
    AND status = 'active'
  RETURNING * INTO v_res;

  IF NOT FOUND THEN
    SELECT * INTO v_res
    FROM public.app_login_reservations
    WHERE reservation_id = p_reservation_id;

    SELECT * INTO v_email_row
    FROM public.app_login_rate_limits
    WHERE rate_key = v_res.email_key;

    SELECT * INTO v_ip_row
    FROM public.app_login_rate_limits
    WHERE rate_key = v_res.ip_key;

    RETURN QUERY SELECT
      false,
      COALESCE(v_res.status, 'missing'),
      COALESCE(v_email_row.failure_count, 0),
      COALESCE(v_ip_row.failure_count, 0);
    RETURN;
  END IF;

  SELECT * INTO v_email_row
  FROM public.app_login_rate_limits
  WHERE rate_key = v_res.email_key;

  IF FOUND THEN
    v_email_active_next := GREATEST(0, v_email_row.active_reservations - 1);
    IF v_email_row.locked_until IS NOT NULL AND v_email_row.locked_until > p_now THEN
      v_email_fail_next := v_email_row.failure_count + 1;
      v_email_window := v_email_row.window_started_at;
      v_email_locked_until := v_email_row.locked_until;
    ELSIF v_email_row.window_started_at <= v_window_cutoff
       OR (v_email_row.locked_until IS NOT NULL AND v_email_row.locked_until <= p_now) THEN
      v_email_fail_next := 1;
      v_email_window := p_now;
      IF v_email_fail_next >= p_max_email_attempts THEN
        v_email_locked_until := p_now + v_lockout_interval;
      END IF;
    ELSE
      v_email_fail_next := v_email_row.failure_count + 1;
      v_email_window := v_email_row.window_started_at;
      IF v_email_fail_next >= p_max_email_attempts THEN
        v_email_locked_until := p_now + v_lockout_interval;
      END IF;
    END IF;
  ELSE
    IF v_email_fail_next >= p_max_email_attempts THEN
      v_email_locked_until := p_now + v_lockout_interval;
    END IF;
  END IF;

  INSERT INTO public.app_login_rate_limits (
    rate_key, failure_count, active_reservations, window_started_at, locked_until, updated_at
  ) VALUES (
    v_res.email_key, v_email_fail_next, v_email_active_next, v_email_window, v_email_locked_until, p_now
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    failure_count = EXCLUDED.failure_count,
    active_reservations = EXCLUDED.active_reservations,
    window_started_at = EXCLUDED.window_started_at,
    locked_until = EXCLUDED.locked_until,
    updated_at = EXCLUDED.updated_at;

  SELECT * INTO v_ip_row
  FROM public.app_login_rate_limits
  WHERE rate_key = v_res.ip_key;

  IF FOUND THEN
    v_ip_active_next := GREATEST(0, v_ip_row.active_reservations - 1);
    IF v_ip_row.locked_until IS NOT NULL AND v_ip_row.locked_until > p_now THEN
      v_ip_fail_next := v_ip_row.failure_count + 1;
      v_ip_window := v_ip_row.window_started_at;
      v_ip_locked_until := v_ip_row.locked_until;
    ELSIF v_ip_row.window_started_at <= v_window_cutoff
       OR (v_ip_row.locked_until IS NOT NULL AND v_ip_row.locked_until <= p_now) THEN
      v_ip_fail_next := 1;
      v_ip_window := p_now;
      IF v_ip_fail_next >= p_max_ip_attempts THEN
        v_ip_locked_until := p_now + v_lockout_interval;
      END IF;
    ELSE
      v_ip_fail_next := v_ip_row.failure_count + 1;
      v_ip_window := v_ip_row.window_started_at;
      IF v_ip_fail_next >= p_max_ip_attempts THEN
        v_ip_locked_until := p_now + v_lockout_interval;
      END IF;
    END IF;
  ELSE
    IF v_ip_fail_next >= p_max_ip_attempts THEN
      v_ip_locked_until := p_now + v_lockout_interval;
    END IF;
  END IF;

  INSERT INTO public.app_login_rate_limits (
    rate_key, failure_count, active_reservations, window_started_at, locked_until, updated_at
  ) VALUES (
    v_res.ip_key, v_ip_fail_next, v_ip_active_next, v_ip_window, v_ip_locked_until, p_now
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    failure_count = EXCLUDED.failure_count,
    active_reservations = EXCLUDED.active_reservations,
    window_started_at = EXCLUDED.window_started_at,
    locked_until = EXCLUDED.locked_until,
    updated_at = EXCLUDED.updated_at;

  RETURN QUERY SELECT true, 'failed'::text, v_email_fail_next, v_ip_fail_next;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_complete_login_failure(text, timestamptz, bigint, integer, integer, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_complete_login_failure(text, timestamptz, bigint, integer, integer, bigint) TO school_app_runtime;--> statement-breakpoint

-- 3) تحرير حجز الطلب الناجح مرة واحدة فقط بالتحقق من هوية الحجز وحالته ('active' -> 'succeeded')
CREATE OR REPLACE FUNCTION public.app_release_login_success(
  p_reservation_id text,
  p_now timestamptz
)
RETURNS TABLE (
  released boolean,
  reservation_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_res public.app_login_reservations%ROWTYPE;
  v_lock_a bigint;
  v_lock_b bigint;
BEGIN
  IF p_reservation_id IS NULL OR pg_catalog.btrim(p_reservation_id) = '' THEN
    RETURN QUERY SELECT false, 'missing'::text;
    RETURN;
  END IF;

  SELECT * INTO v_res
  FROM public.app_login_reservations
  WHERE reservation_id = p_reservation_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'missing'::text;
    RETURN;
  END IF;

  v_lock_a := pg_catalog.hashtextextended(v_res.email_key, 0);
  v_lock_b := pg_catalog.hashtextextended(v_res.ip_key, 0);

  IF v_lock_a <= v_lock_b THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
    IF v_lock_b <> v_lock_a THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    END IF;
  ELSE
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_b);
    PERFORM pg_catalog.pg_advisory_xact_lock(v_lock_a);
  END IF;

  -- انتقال ذري وحيد للحجز: لا يُحرر إلا إذا كانت حالته ما زالت 'active'
  UPDATE public.app_login_reservations
  SET
    status = 'succeeded',
    finalized_at = p_now
  WHERE reservation_id = p_reservation_id
    AND status = 'active'
  RETURNING * INTO v_res;

  IF NOT FOUND THEN
    SELECT * INTO v_res
    FROM public.app_login_reservations
    WHERE reservation_id = p_reservation_id;

    RETURN QUERY SELECT false, COALESCE(v_res.status, 'missing');
    RETURN;
  END IF;

  UPDATE public.app_login_rate_limits
  SET
    active_reservations = GREATEST(0, active_reservations - 1),
    updated_at = p_now
  WHERE rate_key = v_res.email_key;

  DELETE FROM public.app_login_rate_limits
  WHERE rate_key = v_res.email_key
    AND failure_count = 0
    AND active_reservations = 0;

  UPDATE public.app_login_rate_limits
  SET
    active_reservations = GREATEST(0, active_reservations - 1),
    updated_at = p_now
  WHERE rate_key = v_res.ip_key;

  DELETE FROM public.app_login_rate_limits
  WHERE rate_key = v_res.ip_key
    AND failure_count = 0
    AND active_reservations = 0;

  RETURN QUERY SELECT true, 'succeeded'::text;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_release_login_success(text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_release_login_success(text, timestamptz) TO school_app_runtime;

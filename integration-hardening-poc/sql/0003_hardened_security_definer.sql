-- 0003_hardened_security_definer.sql
-- دوال SECURITY DEFINER مملوكة لمالك القاعدة (pgadmin)
-- مع SET search_path = '' وتقييد كامل بالأسماء المؤهلة (pg_catalog / public)
-- ومنع أي عودة غير مبررة لبيانات إضافية أو اختيار عشوائي بـ LIMIT 1.

CREATE OR REPLACE FUNCTION public.auth_lookup_user_for_login(p_email text)
RETURNS TABLE (
  user_id text,
  institution_id text,
  email text,
  password_hash text,
  role text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_normalized text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_count integer;
BEGIN
  IF v_normalized IS NULL OR v_normalized = '' THEN
    RETURN;
  END IF;

  SELECT pg_catalog.count(*)::integer
  INTO v_count
  FROM public.users u
  INNER JOIN public.memberships m
    ON m.user_id = u.id
   AND m.institution_id = u.institution_id
  WHERE pg_catalog.lower(pg_catalog.btrim(u.email)) = v_normalized;

  IF v_count > 1 THEN
    RAISE EXCEPTION 'AMBIGUOUS_EMAIL_IDENTITY: duplicate login account matched'
      USING ERRCODE = '21000';
  END IF;

  RETURN QUERY
  SELECT
    u.id AS user_id,
    m.institution_id AS institution_id,
    u.email AS email,
    u.password_hash AS password_hash,
    m.role AS role
  FROM public.users u
  INNER JOIN public.memberships m
    ON m.user_id = u.id
   AND m.institution_id = u.institution_id
  WHERE pg_catalog.lower(pg_catalog.btrim(u.email)) = v_normalized;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.auth_lookup_user_for_login(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_lookup_user_for_login(text) TO school_app_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.auth_verify_session_token(p_token_hash text)
RETURNS TABLE (
  user_id text,
  institution_id text,
  email text,
  full_name text,
  role text,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    u.id AS user_id,
    m.institution_id AS institution_id,
    u.email AS email,
    u.full_name AS full_name,
    m.role AS role,
    s.expires_at AS expires_at,
    s.revoked_at AS revoked_at
  FROM public.sessions s
  INNER JOIN public.users u
    ON u.id = s.user_id
   AND u.institution_id = s.institution_id
  INNER JOIN public.memberships m
    ON m.user_id = u.id
   AND m.institution_id = s.institution_id
  WHERE s.token_hash = p_token_hash;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.auth_verify_session_token(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_verify_session_token(text) TO school_app_runtime;--> statement-breakpoint

-- دوال Rate Limiting مضبوطة عبر SECURITY DEFINER دون كشف جدول app_login_rate_limits مباشرة لـ school_app_runtime
CREATE OR REPLACE FUNCTION public.app_check_login_rate_limit(
  p_rate_key text,
  p_now timestamptz,
  p_window_ms bigint
)
RETURNS TABLE (
  is_locked boolean,
  retry_after_seconds integer,
  failure_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.app_login_rate_limits%ROWTYPE;
  v_window_cutoff timestamptz := p_now - (p_window_ms * interval '1 millisecond');
BEGIN
  SELECT * INTO v_row
  FROM public.app_login_rate_limits
  WHERE rate_key = p_rate_key;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, 0;
    RETURN;
  END IF;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > p_now THEN
    RETURN QUERY SELECT
      true,
      GREATEST(1, pg_catalog.ceil(pg_catalog.date_part('epoch', v_row.locked_until - p_now))::integer),
      v_row.failure_count;
    RETURN;
  END IF;

  IF v_row.window_started_at <= v_window_cutoff THEN
    RETURN QUERY SELECT false, 0, 0;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, 0, v_row.failure_count;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_check_login_rate_limit(text, timestamptz, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_check_login_rate_limit(text, timestamptz, bigint) TO school_app_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.app_record_login_failure(
  p_rate_key text,
  p_now timestamptz,
  p_window_ms bigint,
  p_max_attempts integer,
  p_lockout_ms bigint
)
RETURNS TABLE (
  is_locked boolean,
  retry_after_seconds integer,
  failure_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.app_login_rate_limits%ROWTYPE;
  v_window_cutoff timestamptz := p_now - (p_window_ms * interval '1 millisecond');
  v_new_count integer;
  v_locked_until timestamptz;
BEGIN
  INSERT INTO public.app_login_rate_limits AS rl (
    rate_key, failure_count, window_started_at, locked_until, updated_at
  ) VALUES (
    p_rate_key, 1, p_now,
    CASE WHEN 1 >= p_max_attempts THEN p_now + (p_lockout_ms * interval '1 millisecond') ELSE NULL END,
    p_now
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    failure_count = CASE
      WHEN rl.locked_until IS NOT NULL AND rl.locked_until > p_now THEN rl.failure_count
      WHEN rl.window_started_at <= v_window_cutoff THEN 1
      WHEN rl.locked_until IS NOT NULL AND rl.locked_until <= p_now THEN 1
      ELSE rl.failure_count + 1
    END,
    window_started_at = CASE
      WHEN rl.locked_until IS NOT NULL AND rl.locked_until > p_now THEN rl.window_started_at
      WHEN rl.window_started_at <= v_window_cutoff THEN p_now
      WHEN rl.locked_until IS NOT NULL AND rl.locked_until <= p_now THEN p_now
      ELSE rl.window_started_at
    END,
    locked_until = CASE
      WHEN rl.locked_until IS NOT NULL AND rl.locked_until > p_now THEN rl.locked_until
      WHEN (
        CASE
          WHEN rl.window_started_at <= v_window_cutoff THEN 1
          WHEN rl.locked_until IS NOT NULL AND rl.locked_until <= p_now THEN 1
          ELSE rl.failure_count + 1
        END
      ) >= p_max_attempts THEN p_now + (p_lockout_ms * interval '1 millisecond')
      ELSE NULL
    END,
    updated_at = p_now
  RETURNING * INTO v_row;

  v_new_count := v_row.failure_count;
  v_locked_until := v_row.locked_until;

  IF v_locked_until IS NOT NULL AND v_locked_until > p_now THEN
    RETURN QUERY SELECT
      true,
      GREATEST(1, pg_catalog.ceil(pg_catalog.date_part('epoch', v_locked_until - p_now))::integer),
      v_new_count;
  ELSE
    RETURN QUERY SELECT false, 0, v_new_count;
  END IF;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_record_login_failure(text, timestamptz, bigint, integer, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_record_login_failure(text, timestamptz, bigint, integer, bigint) TO school_app_runtime;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.app_clear_login_failures(p_rate_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.app_login_rate_limits WHERE rate_key = p_rate_key;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.app_clear_login_failures(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_clear_login_failures(text) TO school_app_runtime;

-- 0002_email_identity_and_security_logs.sql
-- 1) قرار هوية الحساب والبريد الإلكتروني داخل تطبيق المدارس المستقل:
-- البريد الإلكتروني فريد على مستوى تطبيق المدارس (بنفس صيغة أحرف صغيرة وبدون فراغات)،
-- ولا يعتمد على حساسية الأحرف، ويبقى تطبيق المدارس معزولاً تماماً عن تطبيقات الجامعات والمعاهد واللغات.

CREATE UNIQUE INDEX IF NOT EXISTS "uq_users_email_normalized"
  ON public.users USING btree (pg_catalog.lower(pg_catalog.btrim("email")));--> statement-breakpoint

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS "chk_users_email_normalized";--> statement-breakpoint
ALTER TABLE public.users
  ADD CONSTRAINT "chk_users_email_normalized"
  CHECK ("email" = pg_catalog.lower(pg_catalog.btrim("email")));--> statement-breakpoint

-- 2) سجل أمني على مستوى التطبيق منفصل كلياً عن سجلات المدارس (audit_logs)
-- لا يحتوي على institution_id فلا تُنسب أي محاولة بريد غير موجود إلى أي مدرسة.
CREATE TABLE IF NOT EXISTS public.app_security_audit_logs (
  "id" text PRIMARY KEY NOT NULL,
  "event_type" text NOT NULL,
  "attempted_email_masked" text NOT NULL,
  "attempted_email_sha256" text NOT NULL,
  "client_ip" text NOT NULL,
  "outcome" text NOT NULL DEFAULT 'DENIED',
  "details" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_app_security_audit_logs_created"
  ON public.app_security_audit_logs USING btree ("created_at");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_app_security_audit_logs_event"
  ON public.app_security_audit_logs USING btree ("event_type", "created_at");--> statement-breakpoint

-- school_app_runtime يملك INSERT فقط (Append-Only): ممنوع من SELECT/UPDATE/DELETE لحماية خصوصية السجل الأمني العام
REVOKE ALL ON TABLE public.app_security_audit_logs FROM PUBLIC, school_app_runtime;--> statement-breakpoint
GRANT INSERT ON TABLE public.app_security_audit_logs TO school_app_runtime;--> statement-breakpoint

-- 3) جدول حالة Rate Limiting لمحاولات تسجيل الدخول (غير مكشوف مباشرة لـ school_app_runtime)
CREATE TABLE IF NOT EXISTS public.app_login_rate_limits (
  "rate_key" text PRIMARY KEY NOT NULL,
  "failure_count" integer NOT NULL,
  "window_started_at" timestamptz NOT NULL,
  "locked_until" timestamptz,
  "updated_at" timestamptz NOT NULL
);--> statement-breakpoint

REVOKE ALL ON TABLE public.app_login_rate_limits FROM PUBLIC, school_app_runtime;

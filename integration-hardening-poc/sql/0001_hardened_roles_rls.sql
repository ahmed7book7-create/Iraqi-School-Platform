-- 0001_hardened_roles_rls.sql
-- ملاحظة أمنية: لا توجد أي كلمة مرور ثابتة داخل ملفات SQL أو الكود المصدري.
-- يتم إنشاء الدور المقيد بصلاحية NOLOGIN، وتُمنح كلمة المرور عبر بيئة التشغيل/إدارة الأسرار فقط.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'school_app_runtime') THEN
    CREATE ROLE school_app_runtime NOLOGIN
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

REVOKE CREATE ON SCHEMA public FROM PUBLIC;--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM school_app_runtime;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO school_app_runtime;--> statement-breakpoint

DO $$
BEGIN
  EXECUTE format('REVOKE TEMP ON DATABASE %I FROM PUBLIC, school_app_runtime', current_database());
END
$$;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.institutions,
  public.users,
  public.memberships,
  public.sessions,
  public.students,
  public.audit_logs
TO school_app_runtime;--> statement-breakpoint

ALTER TABLE public.institutions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.institutions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "institutions_tenant_isolation" ON public.institutions;--> statement-breakpoint
CREATE POLICY "institutions_tenant_isolation" ON public.institutions
  FOR ALL
  TO school_app_runtime
  USING ("id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "users_tenant_isolation" ON public.users;--> statement-breakpoint
CREATE POLICY "users_tenant_isolation" ON public.users
  FOR ALL
  TO school_app_runtime
  USING ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.memberships FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "memberships_tenant_isolation" ON public.memberships;--> statement-breakpoint
CREATE POLICY "memberships_tenant_isolation" ON public.memberships
  FOR ALL
  TO school_app_runtime
  USING ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.sessions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "sessions_tenant_isolation" ON public.sessions;--> statement-breakpoint
CREATE POLICY "sessions_tenant_isolation" ON public.sessions
  FOR ALL
  TO school_app_runtime
  USING ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.students FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "students_tenant_isolation" ON public.students;--> statement-breakpoint
CREATE POLICY "students_tenant_isolation" ON public.students
  FOR ALL
  TO school_app_runtime
  USING ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS "audit_logs_tenant_isolation" ON public.audit_logs;--> statement-breakpoint
CREATE POLICY "audit_logs_tenant_isolation" ON public.audit_logs
  FOR ALL
  TO school_app_runtime
  USING ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(pg_catalog.current_setting('app.current_institution_id', true), ''));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime LOGIN PASSWORD 'AppRuntimeTest#2026'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  "institutions",
  "users",
  "memberships",
  "sessions",
  "students",
  "audit_logs"
TO app_runtime;--> statement-breakpoint

ALTER TABLE "institutions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "institutions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "institutions_tenant_isolation" ON "institutions"
  FOR ALL
  TO app_runtime
  USING ("id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("id" = NULLIF(current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "users_tenant_isolation" ON "users"
  FOR ALL
  TO app_runtime
  USING ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "memberships_tenant_isolation" ON "memberships"
  FOR ALL
  TO app_runtime
  USING ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sessions_tenant_isolation" ON "sessions"
  FOR ALL
  TO app_runtime
  USING ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE "students" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "students" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "students_tenant_isolation" ON "students"
  FOR ALL
  TO app_runtime
  USING ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''));--> statement-breakpoint

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs"
  FOR ALL
  TO app_runtime
  USING ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''))
  WITH CHECK ("institution_id" = NULLIF(current_setting('app.current_institution_id', true), ''));
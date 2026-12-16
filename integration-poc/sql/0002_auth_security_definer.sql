-- دالتان محدودتا النطاق بصلاحية SECURITY DEFINER مملوكتان لمالك القاعدة (pgadmin)
-- لحل معضلة التحقق من الدخول والجلسة دون منح app_runtime صلاحية استعلام شامل على users/sessions/memberships

CREATE OR REPLACE FUNCTION public.auth_lookup_user_for_login(p_email text)
RETURNS TABLE (
  user_id text,
  institution_id text,
  email text,
  full_name text,
  password_hash text,
  role text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.id AS user_id,
    m.institution_id AS institution_id,
    u.email AS email,
    u.full_name AS full_name,
    u.password_hash AS password_hash,
    m.role AS role
  FROM public.users u
  INNER JOIN public.memberships m
    ON m.user_id = u.id
   AND m.institution_id = u.institution_id
  WHERE lower(u.email) = lower(trim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.auth_lookup_user_for_login(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_lookup_user_for_login(text) TO app_runtime;

CREATE OR REPLACE FUNCTION public.auth_verify_session_token(p_token_hash text)
RETURNS TABLE (
  token_hash text,
  user_id text,
  institution_id text,
  email text,
  full_name text,
  role text,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.token_hash AS token_hash,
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
  WHERE s.token_hash = p_token_hash
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.auth_verify_session_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_verify_session_token(text) TO app_runtime;

-- Consultas de verificación read-only para revisar notification_preferences.

SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND table_name = 'notification_preferences'
  AND grantee IN ('anon', 'authenticated')
ORDER BY grantee, privilege_type;

SELECT relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE oid = 'public.notification_preferences'::regclass;

SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'notification_preferences'
ORDER BY policyname;

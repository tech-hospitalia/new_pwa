-- 0004: bind sessions to the surface (patient / provider / admin) they were created on, in addition to the tenant.
-- Defense in depth: even if a browser ever presented a patient-surface cookie to the admin host, it would not authenticate.
ALTER TABLE app.sessions ADD COLUMN surface app.app_surface NOT NULL DEFAULT 'patient';
ALTER TABLE app.sessions ALTER COLUMN surface DROP DEFAULT;

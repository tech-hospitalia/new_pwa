-- Superuser bootstrap: roles and database. Run with psql as a superuser:
--   psql -v db=hl_dev -v migrator_pw=... -v app_pw=... -v worker_pw=... -f infra/db/bootstrap.sql
-- Idempotent. Creates no tables (migrations do that as hl_migrator).
\set ON_ERROR_STOP on

SELECT format('CREATE ROLE hl_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD %L', :'migrator_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hl_migrator') \gexec
SELECT format('ALTER ROLE hl_migrator BYPASSRLS PASSWORD %L', :'migrator_pw') \gexec

SELECT format('CREATE ROLE hl_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hl_app') \gexec
SELECT format('ALTER ROLE hl_app PASSWORD %L', :'app_pw') \gexec

-- Outbox worker identity (R-20): separate from request serving; no RLS bypass.
SELECT format('CREATE ROLE hl_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD %L', :'worker_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hl_worker') \gexec
SELECT format('ALTER ROLE hl_worker LOGIN NOBYPASSRLS PASSWORD %L', :'worker_pw') \gexec

-- Owner of narrowly scoped SECURITY DEFINER functions. Cannot log in.
SELECT 'CREATE ROLE hl_definer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hl_definer') \gexec
-- Migrator may create objects owned by hl_definer (needs membership to ALTER ... OWNER TO).
GRANT hl_definer TO hl_migrator;

SELECT format('CREATE DATABASE %I OWNER hl_migrator', :'db')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

\connect :db
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO hl_app, hl_worker, hl_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
-- Required for EXCLUDE constraints mixing equality (uuid) and range overlap (bookings).
CREATE EXTENSION IF NOT EXISTS btree_gist;

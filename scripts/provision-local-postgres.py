#!/usr/bin/env python3
"""Provision project-owned databases on the existing local PostgreSQL instance."""

import os
import secrets
import subprocess
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
HOST = os.environ.get("CAREPATH_PG_SOCKET", "/tmp")
PORT = os.environ.get("CAREPATH_PG_PORT", "5432")
PROJECTS = (
    ("carepath_dev", ROOT / "backend" / ".env", "development"),
    ("carepath_test", ROOT / ".local" / "test.env", "test"),
    ("carepath_integration", ROOT / ".local" / "integration.env", "staging"),
    ("carepath_local", ROOT / ".local" / "production.env", "local_production"),
)
if not HOST.startswith("/") or not PORT.isdecimal():
    raise SystemExit("Use an existing local Unix socket directory and numeric port.")

def run_psql(*args, statement=None, extra_env=None):
    return subprocess.run(
        ["psql", "-X", "-w", "-h", HOST, "-p", PORT, "-d", "postgres",
         "-v", "ON_ERROR_STOP=1", *args],
        env={**os.environ, **(extra_env or {})},
        input=statement,
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout.strip()

def object_state(name):
    role_exists, db_exists, owned = run_psql("-At", "-c", f"""
        SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = '{name}'),
               EXISTS(SELECT 1 FROM pg_database WHERE datname = '{name}'),
               EXISTS(SELECT 1 FROM pg_database WHERE datname = '{name}'
                      AND pg_get_userbyid(datdba) = '{name}')
    """).split("|")
    return role_exists == "t", db_exists == "t", owned == "t"

def provision():
    admin = run_psql("-At", "-c", "SELECT current_user")
    print(f"Connected to the existing PostgreSQL instance as {admin}.")
    for name, config, _ in PROJECTS:
        has_role, has_db, owned = object_state(name)
        if has_role != has_db or (has_db and not owned):
            raise SystemExit(f"Incomplete or conflicting PostgreSQL objects for {name}; no changes made.")
        if has_db and not config.is_file():
            raise SystemExit(f"{name} exists without its project configuration. Supply connection settings before proceeding.")
        if config.is_file() and not has_db:
            raise SystemExit(f"Configuration for {name} exists but the database/role was not found.")
    for name, config, environment in PROJECTS:
        if config.exists():
            print(f"Preserved configuration for {name}.")
            continue
        password = secrets.token_urlsafe(32)
        run_psql(statement=rf"""
\getenv project_password CAREPATH_GENERATED_ROLE_PASSWORD
CREATE ROLE {name} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'project_password';
CREATE DATABASE {name} OWNER {name} TEMPLATE template0;
REVOKE ALL ON DATABASE {name} FROM PUBLIC;
""", extra_env={"CAREPATH_GENERATED_ROLE_PASSWORD": password})
        config.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        socket_query = f"host={quote(HOST, safe='')}&port={PORT}"
        dsn = f"postgresql+psycopg://{name}:{password}@/{name}?{socket_query}"
        values = {
            "APP_ENVIRONMENT": environment,
            "APP_DATABASE_URL": dsn,
            "APP_AUTH_SECRET": secrets.token_urlsafe(48),
        }
        if environment == "development":
            values["APP_DEV_MAIL_DIR"] = str((ROOT / ".local" / "mail").resolve())
        if environment == "staging":
            values["APP_PUBLIC_ORIGIN"] = "https://frontend.integration.test"
            values["APP_ADMIN_ORIGIN"] = "https://admin.integration.test"
        if environment == "local_production":
            values["APP_PUBLIC_ORIGIN"] = "https://localhost:8443"
            values["APP_ADMIN_ORIGIN"] = "https://127.0.0.1:8443"
            values["APP_DEV_MAIL_DIR"] = str(ROOT / ".local" / "production-mail")
            values["APP_PAYMENTS_SIMULATION_ENABLED"] = "true"
            values["APP_PAYMENTS_SIMULATION_SECRET"] = secrets.token_urlsafe(48)
            values["APP_PASSPORT_FIELDS_ENABLED"] = "true"
            values["APP_PASSPORT_FIELD_SECRET"] = secrets.token_urlsafe(48)
        fd = os.open(config, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w") as output:
            for key, value in values.items():
                output.write(f'{key}="{value}"\n')
        print(f"Created the restricted role/database {name} and its private environment file.")

if __name__ == "__main__":
    provision()

#!/usr/bin/env python3
"""Verify a PostgreSQL integration dump by restoring it into a fresh scratch database."""

import os
import secrets
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit


def run(env, command, *, query=None):
    result = subprocess.run(command, env=env, input=query, text=True, check=True,
                            stdout=subprocess.PIPE)
    return result.stdout.strip()


def drill(dsn):
    url = urlsplit(dsn)
    options = parse_qs(url.query)
    source = url.path.lstrip("/")
    host = options.get("host", [url.hostname])[0]
    port = str(options.get("port", [url.port or 5432])[0])
    if source != "carepath_integration" or not host or not host.startswith("/"):
        raise SystemExit("Provide the provisioned local carepath_integration socket URL.")
    common = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    common.update({"PGHOST": host, "PGPORT": port})
    integration = {**common, "PGUSER": unquote(url.username or ""),
                   "PGPASSWORD": unquote(url.password or "")}
    scratch = f"carepath_restore_{secrets.token_hex(8)}"
    marker = secrets.token_hex(16)
    marker_uuid = f"{marker[:8]}-{marker[8:12]}-{marker[12:16]}-{marker[16:20]}-{marker[20:]}"
    with tempfile.TemporaryDirectory(prefix="carepath-backup-") as folder:
        backup = str(Path(folder) / "integration.dump")
        run(integration, ["psql", "-X", "-w", "-v", "ON_ERROR_STOP=1", "-d", source], query=f"""
            INSERT INTO audit_events (id, action, resource_type, result)
            VALUES ('{marker_uuid}', 'backup_drill', 'synthetic', 'success');
        """)
        run(integration, ["pg_dump", "-w", "-Fc", "--no-owner", "--no-acl",
                          "-f", backup, source])
        run(common, ["createdb", "-w", "-T", "template0", scratch])
        try:
            run(common, ["pg_restore", "-w", "--exit-on-error", "--no-owner", "--no-acl",
                         "-d", scratch, backup])
            query = (
                "SELECT version_num FROM alembic_version; "
                f"SELECT count(*) FROM audit_events WHERE id = '{marker_uuid}' AND action = 'backup_drill';"
            )
            expected = run(integration, ["psql", "-X", "-w", "-At", "-d", source, "-c", query])
            restored = run(common, ["psql", "-X", "-w", "-At", "-d", scratch, "-c", query])
            if expected != restored or not restored.endswith("\n1"):
                raise SystemExit("Restore verification failed.")
            print("Restored the migration version and synthetic audit marker successfully.")
        finally:
            run(common, ["dropdb", "-w", scratch])


if __name__ == "__main__":
    drill(os.environ.get("APP_DATABASE_URL", ""))

#!/usr/bin/env python3
"""Run the production builds and a private PostgreSQL-backed localhost service."""

import argparse
import fcntl
import io
import json
import os
import re
import secrets
import shlex
import signal
import ssl
import subprocess
import tempfile
import time
import unicodedata
import wave
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import HTTPSHandler, ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"
RUNTIME = LOCAL / "production-runtime"
ENV_FILE = LOCAL / "production.env"
BACKEND = ROOT / "backend"
PUBLIC_ORIGIN = "https://localhost:8443"
ADMIN_ORIGIN = "https://127.0.0.1:8443"
API_PORT = 18400
CERT = RUNTIME / "localhost.crt"
KEY = RUNTIME / "localhost.key"
NGINX = RUNTIME / "nginx.conf"
DATABASE = "carepath_local"
CARE_SECRETS = {"HEALTH_CARE", "DEEPSEEK_API_KEY", "OPENAI_API_KEY"}
EPHEMERAL_TABLE = "passport_payloads"
RESTORE_SENTINELS = {
    "bookings": "id::text || ':' || status || ':' || revision::text",
    "flow_templates": "id::text || ':' || scope || ':' || revision::text",
    "audit_events": "id::text || ':' || action || ':' || result",
}


def load_environment():
    if not ENV_FILE.is_file():
        raise SystemExit("Run scripts/provision-local-postgres.py first.")
    if ENV_FILE.stat().st_mode & 0o077:
        raise SystemExit("Restrict .local/production.env to its owner (chmod 600).")
    values = {}
    for line in ENV_FILE.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, raw = line.split("=", 1)
        value = shlex.split(raw, comments=True)
        if (not key.startswith("APP_") and key not in CARE_SECRETS) or len(value) != 1:
            raise SystemExit("Invalid entry in .local/production.env.")
        values[key] = value[0]
    if (values.get("APP_ENVIRONMENT") != "local_production"
            or values.get("APP_PUBLIC_ORIGIN") != PUBLIC_ORIGIN
            or values.get("APP_ADMIN_ORIGIN") != ADMIN_ORIGIN):
        raise SystemExit("Expected local production and the documented loopback origins.")
    verify_database(values["APP_DATABASE_URL"])
    return {**{key: value for key, value in os.environ.items() if not key.startswith("APP_")}, **values}


def verify_database(dsn):
    url = urlsplit(dsn)
    options = parse_qs(url.query)
    socket = options.get("host", [""])[0]
    if (url.scheme != "postgresql+psycopg" or url.path != "/carepath_local"
            or url.username != "carepath_local" or not socket.startswith("/")):
        raise SystemExit("Local production must use the dedicated carepath_local PostgreSQL socket.")
    return url, socket, options.get("port", ["5432"])[0]


def run(args, *, cwd=ROOT, env=None):
    subprocess.run(args, cwd=cwd, env=env, check=True)


def generate_certificate():
    if CERT.exists() and KEY.exists():
        if subprocess.run(
            ["openssl", "x509", "-checkend", "172800", "-noout", "-in", CERT],
            stdout=subprocess.DEVNULL, check=False,
        ).returncode == 0:
            return
    run([
        "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "365",
        "-keyout", KEY, "-out", CERT, "-subj", "/CN=CarePath local production",
        "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ])
    KEY.chmod(0o600)


def render_nginx():
    template = (ROOT / "deploy" / "nginx" / "carepath.conf.template").read_text()
    values = {
        "BACKEND_PORT": API_PORT,
        "LISTEN": "127.0.0.1:8443",
        "PUBLIC_HOST": "localhost",
        "ADMIN_HOST": "127.0.0.1",
        "PUBLIC_CERT": CERT,
        "ADMIN_CERT": CERT,
        "PUBLIC_KEY": KEY,
        "ADMIN_KEY": KEY,
        "PUBLIC_ROOT": ROOT / "frontend" / "dist",
        "ADMIN_ROOT": ROOT / "admin-frontend" / "dist",
    }
    for slot, value in values.items():
        template = template.replace(f"@{slot}@", str(value))
    NGINX.write_text(
        f'pid "{RUNTIME / "nginx.pid"}";\nerror_log "{RUNTIME / "nginx.log"}";\n'
        "worker_processes 1;\nevents {}\nhttp {\n"
        "ssl_protocols TLSv1.2 TLSv1.3;\n"
        "types { text/html html; text/css css; application/javascript js mjs; "
        "application/json json; image/svg+xml svg; image/png png; image/x-icon ico; }\n"
        f"{template}\n}}\n"
    )


def check_ready():
    transport = build_opener(
        ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context(cafile=str(CERT)))
    )
    for origin, prefix in ((PUBLIC_ORIGIN, "/api/v1"), (ADMIN_ORIGIN, "/api/admin/v1")):
        with transport.open(origin + prefix + "/ready", timeout=2) as response:
            if response.status != 200:
                raise RuntimeError(f"{origin} is not ready.")


def synthetic_clip(voice, sentence):
    """Use macOS voices only. Wrap raw PCM with the same 44-byte WAV header as the browser."""
    with tempfile.TemporaryDirectory() as directory:
        sample = Path(directory) / "sample.aiff"
        try:
            subprocess.run(["/usr/bin/say", "-v", voice, "-o", sample, sentence], check=True, timeout=15)
            pcm = subprocess.check_output([
                "ffmpeg", "-nostdin", "-v", "error", "-i", sample,
                "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1",
            ], timeout=15)
        except (OSError, subprocess.SubprocessError):
            raise SystemExit(f"Cannot synthesize speech. Check macOS voice {voice} and ffmpeg.") from None
    if not any(pcm) or len(pcm) % 2 or len(pcm) > 30 * 16000 * 2:
        raise SystemExit(f"Invalid synthetic audio for {voice}.")
    with io.BytesIO() as data:
        with wave.open(data, "wb") as wav:
            wav.setparams((1, 2, 16000, 0, "NONE", "NONE"))
            wav.writeframes(pcm)
        return data.getvalue()


def transcript_words(text):
    return "".join(c for c in text.casefold().replace("三", "3")
                   if not c.isspace() and not unicodedata.category(c).startswith("P"))


def check_speech(post, check):
    cases = (
        ("en", "Samantha", "Can I get a printed receipt here?", ("打印|纸质", "收据|票据|发票")),
        ("zh-CN", "Tingting", "请在三天后领取报告。",
         (r"\b(?:collect|get|pick up|retrieve)\b", r"\b(?:reports?|results?)\b", r"\b(?:in|after) (?:3|three) days\b")),
    )
    # Prepare both voices before spending any requests.
    clips = [synthetic_clip(voice, sentence) for _, voice, sentence, _ in cases]
    for (source, _, sentence, anchors), clip in zip(cases, clips):
        draft = post("transcribe", clip, {"Content-Type": "audio/wav", "X-Care-Audio-Consent": "deepseek"})
        text = draft.get("text")
        if (draft.get("kind") != "draft" or not isinstance(text, str)
                or transcript_words(text) != transcript_words(sentence)):
            raise SystemExit(f"Transcription from {source} needs review. No retry performed.")
        result = check("translate", text, source=source)
        line = result.get("translation")
        if (result.get("kind") != "translated" or not isinstance(line, str)
                or not all(re.search(anchor, line, re.I) for anchor in anchors)):
            raise SystemExit(f"Speech translation from {source} needs review. No retry performed.")
    print("Both synthetic speech and translation checks OK (deepseek).")


def check_ai(communication=False, speech=False):
    """Test only the running server's active provider. Never print request or response bodies."""
    transport = build_opener(
        ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context(cafile=str(CERT)))
    )
    prefix = PUBLIC_ORIGIN + "/api/v1/care"

    def read_result(request, timeout):
        with transport.open(request, timeout=timeout) as response:
            result = json.load(response)
        if not isinstance(result, dict):
            raise SystemExit("Unexpected consultation response. No retry performed.")
        return result

    capabilities = read_result(prefix + "/capabilities", timeout=3)
    provider = capabilities["provider"]
    if provider not in ("deepseek", "openai", "local"):
        raise SystemExit("Unexpected provider.")

    def post(path, data, headers):
        request = Request(prefix + "/" + path, data=data, headers={"Origin": PUBLIC_ORIGIN, **headers})
        return read_result(request, timeout=20)

    def check(path, text, **other):
        sample = {"text": text, "provider": provider, "consent": True, **other}
        result = post(path, json.dumps(sample).encode(), {"Content-Type": "application/json"})
        if provider != "local" and result["source"] != "ai":
            raise SystemExit(f"{path} returned no model result. No retry performed.")
        return result

    if speech:
        if provider != "deepseek" or capabilities.get("asr") != provider:
            raise SystemExit("Speech checks require active DeepSeek text and speech capabilities.")
        check_speech(post, check)
        if not communication:
            return

    if communication:
        local = provider == "local"
        symptom = "My tooth has been hurting for two days." if local else "One of my molars is throbbing"
        result = check("interpret", symptom)
        if result.get("department") != "dental" or result.get("phrases") != ["toothache"]:
            raise SystemExit("Symptom extraction failed. No retry performed.")
        lines = (("en", "I have had a cough for 3 days.", "咳嗽"), ("zh-CN", "我牙痛两天了", "toothache")) if local else (
            ("en", "Can I pay here?", "付"), ("zh-CN", "请出示您的预约。", "appointment"))
        for source, sentence, anchor in lines:
            result = check("translate", sentence, source=source)
            if result["kind"] != "translated" or anchor not in result["translation"].lower():
                raise SystemExit(f"Translation from {source} needs review. No retry performed.")
        print(f"Symptom and two translation checks OK ({provider}).")
        return

    result = check("consult", "Toothache", purpose="department")
    if result.get("department") != "dental" or result.get("kind") != "department":
        raise SystemExit("The synthetic term could not be verified. No retry performed.")
    if provider == "local":
        print("Local dictionary OK. No external model is active or was called.")
    else:
        print(f"Verified one synthetic lookup with {provider}.")


def start(rebuild):
    env = load_environment()
    RUNTIME.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (RUNTIME / "service.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Local production is already starting or running.") from None

        if rebuild or not (BACKEND / ".venv" / "bin" / "alembic").exists():
            extras = ["--extra", "voice"] if env.get("APP_CARE_KOKORO_DIR") else []
            run(["uv", "sync", "--locked", *extras], cwd=BACKEND)
        for frontend in (ROOT / "frontend", ROOT / "admin-frontend"):
            if rebuild or not (frontend / "dist" / "index.html").exists():
                run(["npm", "ci"], cwd=frontend)
                run(["npm", "run", "build"], cwd=frontend)
        run([BACKEND / ".venv" / "bin" / "alembic", "upgrade", "head"], cwd=BACKEND, env=env)
        generate_certificate()
        render_nginx()
        nginx = ["nginx", "-p", f"{RUNTIME}/", "-e", RUNTIME / "nginx-bootstrap.log", "-c", NGINX]
        run([*nginx, "-t"])

        children = []
        def handle_stop(signum, frame):
            raise KeyboardInterrupt

        signal.signal(signal.SIGTERM, handle_stop)
        try:
            with (RUNTIME / "backend.log").open("a") as log:
                children.append(subprocess.Popen([
                    BACKEND / ".venv" / "bin" / "uvicorn", "app.main:app", "--host", "127.0.0.1",
                    "--port", str(API_PORT), "--forwarded-allow-ips", "127.0.0.1", "--no-access-log",
                ], cwd=BACKEND, env=env, stdout=log, stderr=log))
            children.append(subprocess.Popen([*nginx, "-g", "daemon off;"], cwd=ROOT))
            deadline = time.monotonic() + 12
            while True:
                if any(process.poll() is not None for process in children):
                    raise SystemExit("A service failed to start. Check private production-runtime logs.")
                try:
                    check_ready()
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise SystemExit("Readiness check failed. Check private production-runtime logs.") from None
                    time.sleep(0.25)
            print(f"Local production ready. Public {PUBLIC_ORIGIN} / admin {ADMIN_ORIGIN}", flush=True)
            print(f"Simulated mail inbox: {env['APP_DEV_MAIL_DIR']}", flush=True)
            while all(process.poll() is None for process in children):
                time.sleep(0.5)
            raise SystemExit("A production process exited. Check private production-runtime logs.")
        except KeyboardInterrupt:
            pass
        finally:
            for process in reversed(children):
                if process.poll() is None:
                    process.terminate()
            for process in children:
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def backup_environments():
    env = load_environment()
    url, socket, port = verify_database(env["APP_DATABASE_URL"])
    maintenance = {k: v for k, v in env.items() if not k.startswith(("APP_", "PG"))}
    maintenance.update(PGHOST=socket, PGPORT=port, PGCONNECT_TIMEOUT="4")
    source = {**maintenance, "PGUSER": DATABASE, "PGPASSWORD": unquote(url.password or "")}
    return source, maintenance


def write_archive(destination, env, *, snapshot=None):
    options = ["pg_dump", "-w", "-Fc", "--no-owner", "--no-acl",
               f"--exclude-table-data=public.{EPHEMERAL_TABLE}"]
    if snapshot is not None:
        options.append(f"--snapshot={snapshot}")
    partial = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=destination.parent,
                                         prefix="archive-", suffix=".partial", delete=False) as file:
            partial = Path(file.name)
            private_pg([*options, DATABASE], env, "Writing the backup", stdout=file)
        partial.rename(destination)
    finally:
        if partial is not None:
            partial.unlink(missing_ok=True)


def backup():
    env, _ = backup_environments()
    folder = LOCAL / "backups"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ")
    destination = folder / f"{DATABASE}-{stamp}.dump"
    write_archive(destination, env)
    print(destination)


def private_pg(args, env, action, *, stdout=subprocess.DEVNULL):
    try:
        return subprocess.run(args, env=env, stdout=stdout, stderr=subprocess.DEVNULL, check=True)
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit(f"{action} failed. Check local PostgreSQL access and client tools.") from None


@contextmanager
def read_transaction(database, env):
    # One repeatable-read transaction fingerprints precisely the snapshot supplied to pg_dump.
    command = ["psql", "-XqAtw", "-v", "ON_ERROR_STOP=1", "-d", database]
    session_env = {**env, "PGOPTIONS": "-c statement_timeout=30000 -c lock_timeout=5000"}
    try:
        process = subprocess.Popen(command, env=session_env, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    except OSError:
        raise SystemExit("Could not start the PostgreSQL verification session.") from None

    def query(statement):
        try:
            process.stdin.write(statement + ";\n")
            process.stdin.flush()
            result = process.stdout.readline()
        except OSError:
            result = ""
        if not result:
            raise SystemExit("The PostgreSQL verification query failed.")
        return result.strip()

    try:
        process.stdin.write("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n")
        yield query
    finally:
        process.terminate()
        process.stdin.close()
        process.stdout.close()
        process.wait()


def fingerprint(query):
    revision = query("SELECT coalesce(string_agg(version_num, ',' ORDER BY version_num), '') "
                     "FROM public.alembic_version")
    if not revision:
        raise SystemExit("The database has no applied migration revision.")
    records = {}
    for table, metadata in RESTORE_SENTINELS.items():
        if query(f"SELECT to_regclass('public.{table}') IS NOT NULL") == "t":
            records[table] = query(f"SELECT count(*), min(md5({metadata})), max(md5({metadata})) FROM public.{table}")
    has_payloads = query(f"SELECT to_regclass('public.{EPHEMERAL_TABLE}') IS NOT NULL") == "t"
    return revision, records, has_payloads


def verify_backup():
    source, maintenance = backup_environments()
    scratch = f"carepath_restore_{secrets.token_hex(8)}"
    with tempfile.TemporaryDirectory(prefix="production-restore-", dir=LOCAL) as folder:
        archive = Path(folder) / "production.dump"
        with read_transaction(DATABASE, source) as query:
            snapshot = query("SELECT pg_export_snapshot()")
            if re.fullmatch(r"[0-9A-F-]+", snapshot) is None:
                raise SystemExit("No usable PostgreSQL snapshot was returned.")
            expected = fingerprint(query)
            write_archive(archive, source, snapshot=snapshot)

        contents = private_pg(["pg_restore", "--list", archive], maintenance,
                              "Checking the archive table list", stdout=subprocess.PIPE).stdout
        payload_entry = f"TABLE DATA public {EPHEMERAL_TABLE} ".encode()
        if any(payload_entry in entry for entry in contents.splitlines()):
            raise SystemExit("The archive unexpectedly includes temporary passport payload data.")

        private_pg(["createdb", "-w", "--maintenance-db=postgres", "-T", "template0", scratch],
                   maintenance, "Creating the temporary restore database")
        try:
            private_pg(["psql", "-Xqw", "-v", "ON_ERROR_STOP=1", "-d", "postgres", "-c",
                        f'REVOKE CONNECT ON DATABASE "{scratch}" FROM PUBLIC'],
                       maintenance, "Restricting the temporary restore database")
            private_pg(["pg_restore", "-w", "--exit-on-error", "--no-owner", "--no-acl", "-d", scratch, archive],
                       maintenance, "Restoring the archive")
            with read_transaction(scratch, maintenance) as query:
                restored = fingerprint(query)
                if expected != restored:
                    raise SystemExit("The restored migration revision or anonymous record checks did not match.")
                if restored[2] and query(f"SELECT count(*) FROM public.{EPHEMERAL_TABLE}") != "0":
                    raise SystemExit("The restored database unexpectedly contains temporary passport payloads.")
        finally:
            private_pg(["dropdb", "-w", "--maintenance-db=postgres", scratch],
                       maintenance, f"Removing temporary database {scratch}")
    counts = ", ".join(f"{table}={check.split('|', 1)[0]}" for table, check in restored[1].items())
    payloads = "; temporary passport payloads empty" if restored[2] else ""
    print(f"Verified and cleaned up local restore: {restored[0]} ({counts}{payloads}).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="command", required=True)
    launch = actions.add_parser("start", help="Start services in the foreground; Ctrl+C stops them.")
    launch.add_argument("--rebuild", action="store_true", help="Rebuild both static apps.")
    actions.add_parser("status", help="Check both HTTPS endpoints and database readiness.")
    ai = actions.add_parser("check-ai", allow_abbrev=False,
                            help="Test one synthetic lookup by default. An active external provider may charge for it.")
    ai.add_argument("--communication", action="store_true",
                     help="Check extraction and translation with up to three potentially billed synthetic calls.")
    ai.add_argument("--speech", action="store_true",
                    help="Opt in to up to four potentially billed DeepSeek calls for synthetic speech and translation "
                         "on macOS (up to seven total with --communication). Requires say and ffmpeg.")
    actions.add_parser("backup", help="Write a private PostgreSQL archive.")
    actions.add_parser("verify-backup", help="Restore a fresh archive into a temporary database to check it.")
    args = parser.parse_args()
    if args.command == "start":
        start(args.rebuild)
    elif args.command == "check-ai":
        try:
            check_ai(args.communication, args.speech)
        except (OSError, KeyError, ValueError):
            raise SystemExit("Could not verify the running consultation service. No retry performed.") from None
    elif args.command == "status":
        try:
            check_ready()
        except OSError:
            raise SystemExit("Local production is not ready.") from None
        print("Public and administration HTTPS endpoints are ready.")
    elif args.command == "backup":
        backup()
    else:
        verify_backup()


if __name__ == "__main__":
    main()

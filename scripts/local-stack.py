"""Run with Python 3.14 from the backend checkout. Only manage our private cluster."""

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import signal
import subprocess
import time
import urllib.error
import urllib.request
import sys


def shutdown(_signum, _frame):
    raise SystemExit(0)


signal.signal(signal.SIGTERM, shutdown)
parser = argparse.ArgumentParser()
mode = parser.add_mutually_exclusive_group()
mode.add_argument("--smoke", action="store_true")
mode.add_argument(
    "--existing-ui",
    action="store_true",
    help="Reuse this project’s existing local Angular server",
)
mode.add_argument("--backend-only", action="store_true")
args = parser.parse_args()
base = Path(__file__).resolve().parents[1]
os.chdir(base)
os.umask(0o077)
tools = base / "node_modules/@embedded-postgres/darwin-x64/native/bin"
root = base / "local-data" / ("test" if args.smoke else "dev")
data = root / "pgdata"
ai = base.parent / "ai-job-hunter-ai-service"
ui = base.parent / "ai-job-hunter-frontend"
children = []
name = "hunter_test_" + secrets.token_hex(6) if args.smoke else "hunter"
ui_port = 4201 if args.smoke else 4200
ports = [5433, 8000, 3000]
if args.backend_only:
    try:
        with urllib.request.urlopen("http://127.0.0.1:3000/api/v1/health", timeout=4) as response:
            health = json.load(response)
    except ConnectionRefusedError:
        pass
    except urllib.error.URLError as error:
        if not isinstance(error.reason, ConnectionRefusedError):
            raise SystemExit(f"Cannot check the backend on port 3000: {error}") from error
    else:
        if health != {"api": "ok", "database": "ok", "ai": "ok"}:
            raise SystemExit("Port 3000 is occupied. Check /api/v1/health before starting another instance.")
        print("Backend already running at http://127.0.0.1:3000/api/v1/health (database and AI ready)")
        sys.exit(0)
elif args.existing_ui:
    with urllib.request.urlopen("http://127.0.0.1:4200/", timeout=5) as r:
        if b"<title>AI Job Hunter</title>" not in r.read(100000):
            raise RuntimeError("Expected this workspace's Angular UI on 4200")
else:
    ports.append(ui_port)
for port in ports:
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", port))
root.mkdir(parents=True, exist_ok=True, mode=0o700)


def password(key):
    path = root / key
    if not path.exists():
        with path.open("x") as f:
            f.write(secrets.token_hex(32) + "\n")
    return path.read_text().strip()


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def start(cwd, *cmd, env=None):
    children.append(subprocess.Popen(cmd, cwd=cwd, env=env, start_new_session=True))


def wait(port, path):
    for _ in range(150):
        if any(p.poll() is not None for p in children):
            raise RuntimeError("A local service stopped")
        try:
            with urllib.request.urlopen(
                f"http://127.0.0.1:{port}{path}", timeout=5
            ) as r:
                return r.read()
        except OSError:
            time.sleep(1)
    raise RuntimeError(f"Timeout on {port}")


admin = password("admin")
app = password("app")
if not data.exists():
    run(
        tools / "initdb",
        "-D",
        data,
        "-U",
        "owner",
        "--pwfile",
        root / "admin",
        "--auth=scram-sha-256",
        "--encoding=UTF8",
        "--locale=C",
    )
run(
    tools / "pg_ctl",
    "-D",
    data,
    "-l",
    root / "postgres.log",
    "-o",
    "-p 5433 -h 127.0.0.1 -c unix_socket_directories='' -c timezone=UTC -c shared_buffers=32MB -c max_connections=20",
    "-w",
    "start",
)
try:
    run(
        "node",
        "--input-type=module",
        "-e",
        """
import pg from 'pg';
const client=new pg.Client({host:'127.0.0.1',port:5433,user:'owner',database:'postgres',password:process.env.ADMIN});
await client.connect();
const db=process.env.DB;
if(!(await client.query("SELECT 1 FROM pg_roles WHERE rolname='hunter'")).rowCount)
 await client.query("CREATE ROLE hunter LOGIN PASSWORD '"+process.env.APP+"'");
if(!(await client.query("SELECT 1 FROM pg_database WHERE datname=$1",[db])).rowCount)
 await client.query("CREATE DATABASE "+db+" OWNER hunter");
await client.end();
""",
        env=dict(os.environ, ADMIN=admin, APP=app, DB=name),
    )
    env = dict(
        os.environ,
        DATABASE_URL=f"postgresql://hunter:{app}@127.0.0.1:5433/{name}",
        AUTOMATION_ENABLED="false",
        EMAIL_SENDING_ENABLED="false",
        SETUP_KEY=password("setup"),
        INTERNAL_KEY=secrets.token_hex(32),
        BACKUP_KEY=password("backup-key"),
        SCHEDULE="off" if args.smoke else os.getenv("SCHEDULE", "off"),
        DISCOVERY="off" if args.smoke else os.getenv("DISCOVERY", "off"),
        DATA_MODE=root.name,
    )
    run("node_modules/.bin/prisma", "migrate", "deploy", env=env)
    if args.smoke:
        run(
            "node",
            "--input-type=module",
            "-e",
            """
import pg from 'pg';
import assert from 'node:assert/strict';
const c=new pg.Client({connectionString:process.env.DATABASE_URL});
await c.connect();
assert.deepEqual((await c.query('SELECT * FROM automation_settings WHERE id=1')).rows[0],{
 id:1,mode:'FULL_AUTO',minimumMatchScore:80,dailyApplicationLimit:20,weeklyApplicationLimit:100,automaticRecruiterEmails:true,automationEnabled:false,paused:false});
await c.end();
""",
            env=env,
        )
    start(
        ai,
        ".venv/bin/python",
        "-m",
        "uvicorn",
        "app:app",
        "--host",
        "127.0.0.1",
        "--port",
        "8000",
        "--no-access-log",
        env=dict(os.environ, INTERNAL_KEY=env["INTERNAL_KEY"]),
    )
    assert json.loads(wait(8000, "/health")) == {"status": "ok"}
    start(
        base,
        "node",
        *(["--import", "./scripts/mock-feed.mjs"] if args.smoke else []),
        "dist/main.js",
        env=env,
    )
    expected = {"api": "ok", "ai": "ok", "database": "ok"}
    assert json.loads(wait(3000, "/api/v1/health")) == expected
    assert b"swagger-ui" in wait(3000, "/api/docs")
    if args.smoke:
        secret = secrets.token_hex(24)
        run("node", "scripts/accounts.mjs", env=dict(env, UI_SECRET=secret))
        run("node", "scripts/schedule.mjs", env=env)
        run("node", "scripts/restore-check.mjs", env=env)
        api = children[-1]
        os.killpg(api.pid, signal.SIGINT)
        api.wait(timeout=30)
        children.pop()
        start(
            base, "node", "--import", "./scripts/mock-feed.mjs", "dist/main.js", env=env
        )
        assert json.loads(wait(3000, "/api/v1/health")) == expected
    if not args.existing_ui and not args.backend_only:
        start(
            ui,
            "node",
            "node_modules/@angular/cli/bin/ng.js",
            "serve",
            "--host",
            "127.0.0.1",
            "--port",
            str(ui_port),
        )
    if args.backend_only:
        print("Backend ready at http://127.0.0.1:3000/api/v1/health. Press Ctrl+C to stop.", flush=True)
    else:
        if args.smoke:
            time.sleep(1)
        assert b"<app-root" in wait(ui_port, "/health")
        assert json.loads(wait(ui_port, "/api/v1/health")) == expected
        if args.smoke:
            run("node", "scripts/ui.mjs", env=dict(os.environ, UI_SECRET=secret))
        print(
            "All four services ready on loopback. Angular proxy and Swagger passed.",
            flush=True,
        )
    if not args.smoke:
        while all(p.poll() is None for p in children):
            time.sleep(2)
finally:
    for p in reversed(children):
        if p.poll() is None:
            os.killpg(p.pid, signal.SIGINT)
            p.wait(timeout=20)
    run(tools / "pg_ctl", "-D", data, "-w", "stop")

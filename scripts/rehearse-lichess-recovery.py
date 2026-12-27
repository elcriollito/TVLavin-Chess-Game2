"""Run the Lichess recovery suite on a fresh, loopback-only PostgreSQL 17 cluster."""

import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
TESTS = "tests/lichess-connect/"
MIGRATIONS = [
    "20261201015626_caissa_lichess_connect_s001.sql",
    "20261204010458_caissa_lichess_secure_unlink_hfx003.sql",
    "20261204020813_caissa_lichess_unlink_policy_hfx003c.sql",
]


def isolated_env():
    allowed = {
        "HOME", "USERPROFILE", "PATH", "TEMP", "TMP", "COMSPEC", "WINDIR",
        "SYSTEMROOT", "SYSTEMDRIVE", "PATHEXT", "APPDATA", "LOCALAPPDATA",
        "USERNAME", "USER", "TMPDIR",
    }
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])
    env.update(
        NODE_ENV="test", LC_ALL="C", CAISSA_BROWSER_ORIGINS="https://fixture.invalid",
        PGHOST="127.0.0.1", PGUSER="postgres", PGCLIENTENCODING="UTF8",
        PGDATABASE="postgres", PGPASSWORD=secrets.token_urlsafe(36),
        PGCONNECT_TIMEOUT="5", PGSSLMODE="disable", CAISSA_HFX003_TEST_PORT=port,
        PGPORT=port,
    )
    return env


def rehearse(temp):
    db = temp / "db"
    env = isolated_env()
    env["CAISSA_LICHESS_TEST_DIRECTORY"] = str(db)

    def run(args, stdin=None):
        # pg_ctl's background server must not inherit a captured output pipe.
        sink = subprocess.DEVNULL if args[0] == "pg_ctl" else subprocess.PIPE
        result = subprocess.run(
            args, env=env, cwd=ROOT, input=stdin, timeout=120, stdout=sink, stderr=sink,
        )
        if result.returncode:
            error = (result.stderr or b"").decode("utf8", "replace")
            raise RuntimeError(f"{args[0]} failed: " + error.replace(env["PGPASSWORD"], "[redacted]")[:400])
        return (result.stdout or b"").decode("utf8", "replace").strip()

    def sql(database, query=None, *, script=None):
        args = ["psql", "-X", "-w", "-Atq", "-v", "ON_ERROR_STOP=1", "-d", database]
        if script:
            run([*args, "-f", TESTS + script + ".sql"])
            print("PASS", script, flush=True)
            return
        return run(args, query.encode("utf8"))

    if " 17." not in run(["initdb", "--version"]):
        raise RuntimeError("PostgreSQL 17 required")
    password = temp / "secret"
    password.write_text(env["PGPASSWORD"], encoding="ascii")
    run(["initdb", "-D", db, "--no-locale", "-E", "UTF8", "-U", "postgres",
         "-A", "scram-sha-256", "--pwfile=" + str(password)])
    password.unlink()
    options = (
        "-h 127.0.0.1 -p " + env["PGPORT"] + " -c max_logical_replication_workers=0"
        " -c max_worker_processes=0 -c shared_preload_libraries= -c archive_mode=off -c jit=off"
    )
    run(["pg_ctl", "-D", db, "-l", temp / "db.log", "-w", "-o", options, "start"])
    try:
        if (Path(sql("postgres", "show data_directory")).resolve() != db
                or sql("postgres", "show listen_addresses") != "127.0.0.1"
                or not sql("postgres", "show server_version").startswith("17.")):
            raise RuntimeError("Unexpected cluster")
        print("SQL", sql("postgres", "show server_version"), flush=True)
        sql("postgres", """
            create role service_role nologin bypassrls;
            create role anon nologin;
            create role authenticated nologin;
            create database caissa_hfx003_final;
            create database caissa_hfx_next;
        """)
        for name in ["postgres", "caissa_hfx003_final", "caissa_hfx_next"]:
            sql(name, """
                alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
                alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
            """)
        sql("postgres", script="migration-compatibility-postgres")
        sql("postgres", script="unlink-policy-postgres")
        for name, limit in [("caissa_hfx003_final", 2), ("caissa_hfx_next", 3)]:
            for filename in MIGRATIONS[:limit]:
                sql(name, (ROOT / "supabase/migrations" / filename).read_text(encoding="utf8"))
        sql("caissa_hfx003_final", script="unlink-postgres")
        for flags, files in [
            ([], ["unlink-concurrency-postgres.mjs", "unlink-interruptions-postgres.mjs"]),
            (["--experimental-test-module-mocks"], ["recovery-loopback.mjs"]),
        ]:
            subprocess.run(
                ["node", *flags, "--test", "--test-reporter=tap", *[TESTS + name for name in files]],
                env=env, cwd=ROOT, timeout=120, check=True,
            )
    finally:
        run(["pg_ctl", "-D", db, "-w", "-m", "fast", "stop"])


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="lichess-lab-") as directory:
        rehearse(Path(directory).resolve())

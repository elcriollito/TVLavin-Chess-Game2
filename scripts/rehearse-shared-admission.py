"""Synthetic PostgreSQL 17 rehearsal. No connection parameters or external services."""
from pathlib import Path
import json
import os
import secrets
import socket
import subprocess
import tempfile

if not __debug__:
    raise SystemExit("Run without -O to keep all assertions.")

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / 'tests'
ENV = {k: v for k, v in os.environ.items() if k.upper() in {
    'PATH', 'SYSTEMROOT', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'WINDIR', 'PATHEXT',
    'SYSTEMDRIVE', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'USERNAME', 'USER', 'HOME'}}
with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    PORT = str(sock.getsockname()[1])
ENV.update(PGHOST='127.0.0.1', PGPORT=PORT, PGUSER='postgres', PGDATABASE='postgres',
           PGCLIENTENCODING='UTF8', PGPASSWORD=secrets.token_urlsafe(32),
           PGSSLMODE='disable', PGCONNECT_TIMEOUT='5', LC_ALL='C')


def run(args, sql=None, error=None):
    stream = subprocess.DEVNULL if args[0] == 'pg_ctl' else subprocess.PIPE
    result = subprocess.run(args, cwd=TESTS, env=ENV, input=sql.encode('utf8') if sql else None,
                            stdout=stream, stderr=stream, timeout=120)
    if result.stderr:
        result.stderr = result.stderr.decode('utf8', errors='replace')
    if error:
        assert result.returncode and error in result.stderr, (error, result.stderr[:500])
    elif result.returncode:
        raise RuntimeError((args[0], (result.stderr or '')[:600]))
    return (result.stdout or b'').decode('utf8').replace('\r\n', '\n').strip()


def query(sql, error=None):
    return run(['psql', '-X', '-w', '-Atq', '-v', 'ON_ERROR_STOP=1'], sql, error)


def main():
    assert ' 17.' in run(['initdb', '--version'])
    with tempfile.TemporaryDirectory(prefix='caissa-admission-') as temp:
        root = Path(temp).resolve()
        db = root / 'db'
        password = root / 'bootstrap'
        password.write_text(ENV['PGPASSWORD'], encoding='utf8')
        run(['initdb', '-D', db, '--no-locale', '-E', 'UTF8', '-U', 'postgres', '-A',
             'scram-sha-256', '--pwfile=' + str(password)])
        password.unlink()
        options = (f'-h 127.0.0.1 -p {PORT} -c max_worker_processes=0 -c archive_mode=off '
                   '-c max_logical_replication_workers=0 -c shared_preload_libraries= -c jit=off')
        run(['pg_ctl', '-D', db, '-l', root / 'server.log', '-w', '-o', options, 'start'])
        try:
            assert Path(query('show data_directory')).resolve() == db
            assert query('show listen_addresses') == '127.0.0.1'
            print(json.dumps(dict(postgres=query('show server_version'), loopback=True)), flush=True)
            ENV['CAISSA_DISPOSABLE_DB'] = str(db)
            print(run(['node', 'resource-admission-loopback.mjs']), flush=True)
        finally:
            run(['pg_ctl', '-D', db, '-w', '-m', 'fast', 'stop'])


if __name__ == '__main__':
    main()

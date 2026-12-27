"""Synthetic PostgreSQL 17 rehearsal. No connection parameters or external services."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib
import hmac
import json
import os
import re
import secrets
import socket
import subprocess
import tempfile
import uuid

if not __debug__:
    raise SystemExit("Run without -O to keep all assertions.")

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / 'tests'
MIGRATIONS = ROOT / 'supabase' / 'migrations'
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


def read(name):
    return (TESTS / name).read_text(encoding='utf8')


def install():
    query('create role service_role nologin bypassrls;')
    # Keep the certified LF representation even on core.autocrlf worktrees.
    source = read('account-control-postgres.sql').split('create or replace function pg_temp.assert_true')[0]
    query(re.sub(r'^\\ir \.\./supabase/migrations/([\w.-]+\.sql)$',
                 lambda m: (MIGRATIONS / m[1]).read_text(encoding='utf8'), source, flags=re.M))
    query('alter default privileges in schema public grant all on tables to anon, authenticated, service_role;'
          'alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;')
    versions = ['20261224010000', '20261224010100', '20261224010200', '20261224010300',
                '20261226055000', '20261227043534']
    for version in versions:
        file, = MIGRATIONS.glob(version + '_*.sql')
        sql = file.read_text(encoding='utf8')
        if version == versions[-1]:
            query(sql.replace('dd797cf2ee8bf7eb','0000000000000000'), 'QUOTA_SCHEMA_MISMATCH')
            query(sql.rsplit('commit;', 1)[0] + "do $$begin raise exception 'STOP_TEST';end$$;", 'STOP_TEST')
            assert query("select to_regnamespace('caissa_quota_private') is null") == 't'
        query(sql)
    query(read('scanner-isolation-postgres.sql'))
    print(json.dumps(dict(migrations=versions, scannerIsolation=True, atomicInstall=True)), flush=True)


ROLE = 'set role service_role;'
RATE = 'public.caissa_account_control_rate_limits'
V1 = 'public.consume_caissa_account_control_rate_limit'
V2 = V1 + '_v2'
PRIVATE = 'caissa_quota_private.'
KEYS = [secrets.token_urlsafe(32) for _ in range(4)]


def digest(index, value='caissa-account-quota-key:v2'):
    return hmac.new(KEYS[index].encode(), value.encode(), hashlib.sha256).hexdigest()


def old(user):
    return f"select {V1}('{digest(0, user)}','export',3,3600);"


def admit(i, user, dual=True, ticket=None, previous=None, bucket='export', limit=3, window=3600):
    args = (f"'{digest(i - 1)}','{digest(i - 1, previous or user)}'" if dual else 'null,null')
    return (f"select {V2}('{digest(i, user)}','{bucket}',{limit},{window},"
            f"'{digest(i)}',{args},'{ticket or uuid.uuid4()}');")


def admin(action, *indexes):
    args = ','.join("'" + digest(i) + "'" for i in indexes)
    return f'select {PRIVATE}{action}({args});'


def counts(user, index=0):
    return query(f"select attempts from {RATE} where scope_hash='{digest(index, user)}' and bucket='export';")


def expire_wait():
    # Only the disposable owner has access. There is no application clock override.
    query(f"update {PRIVATE}rotation set drained_at=clock_timestamp()-interval '25 hours';")


def parallel(calls):
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(query, [ROLE + call for call in calls]))


def rehearse():
    assert query("select count(*) from pg_class where relnamespace='caissa_quota_private'::regnamespace "
                 "and relkind='r' and relrowsecurity and relforcerowsecurity") == '3'
    for role in ['anon', 'authenticated', 'service_role']:
        query(f'set role {role};' + admin('begin_rotation', 0, 1), 'permission denied')
        query(f'set role {role};select * from {PRIVATE}receipts;', 'permission denied')
        query(f'set role {role};select * from {RATE};', 'permission denied')
        if role != 'service_role':
            query(f'set role {role};' + admit(1, 'A'), 'permission denied')
    query(ROLE + admit(1, 'A'), 'QUOTA_NOT_ENROLLED')
    assert query(ROLE + old('A') * 2 + old('idle')) == 't\nt\nt'
    query(admin('begin_rotation', 0, 1))
    query(admin('begin_rotation', 0, 2), 'QUOTA_ROTATION_CONFLICT')
    query(ROLE + admit(1, 'A', False), 'QUOTA_GENERATION_MISMATCH')
    query(ROLE + admit(2, 'A'), 'QUOTA_GENERATION_MISMATCH')
    query(ROLE + admit(1, 'A', limit=4), 'QUOTA_INPUT')
    ticket = uuid.uuid4()
    first = admit(1, 'A', ticket=ticket)
    assert parallel([first] * 12) == ['t'] * 12 and counts('A') == '3'
    query(ROLE + admit(1, 'B', ticket=ticket), 'QUOTA_RECEIPT_MISMATCH')
    query(ROLE + admit(1, 'A', previous='B'), 'QUOTA_ALIAS_CONFLICT')
    denied = admit(1, 'A')
    assert query(ROLE + denied * 2) == 'f\nf' and counts('A') == '4'
    assert query(ROLE + admit(1, 'B')) == 't' and counts('B') == '1'
    race = parallel([op for _ in range(8) for op in [old('race'), admit(1, 'race')]])
    assert race.count('t') == 3 and counts('race') == '16' and counts('race', 1) == ''
    interrupted = admit(1, 'interrupt')
    query('begin;' + ROLE + interrupted + 'rollback;')
    assert counts('interrupt') == ''
    assert query(ROLE + interrupted) == 't' and counts('interrupt') == '1'
    query('begin;' + admin('mark_drained', 1) + 'rollback;')
    assert query(ROLE + old('A')) == 'f'
    query(admin('mark_drained', 1))
    query(ROLE + old('A'), 'permission denied')
    query(ROLE + admit(0, 'A', False), 'QUOTA_GENERATION_MISMATCH')
    query(admin('finish_rotation', 1), 'QUOTA_NOT_DRAINED')
    assert query(ROLE + admit(1, 'idle')) == 't' and counts('idle') == '2'
    expire_wait()
    query(admin('finish_rotation', 1))
    assert query(ROLE + admit(1, 'A', False)) == 'f' and counts('A') == '6'
    assert query(ROLE + first) == 't' and counts('A') == '6'
    query(admin('begin_rotation', 0, 2), 'QUOTA_ROTATION_CONFLICT')
    query(admin('begin_rotation', 1, 2))
    mixed = parallel([op for _ in range(6) for op in [admit(1, 'B', False), admit(2, 'B')]])
    assert mixed.count('t') == 2 and counts('B') == '13'
    assert query(ROLE + admit(2, 'A')) == 'f'
    query(admin('mark_drained', 2))
    query(ROLE + admit(1, 'A', False), 'QUOTA_GENERATION_MISMATCH')
    expire_wait()
    query(admin('finish_rotation', 2))
    assert query(ROLE + admit(2, 'A', False)) == 'f' and counts('A') == '8'
    assert counts('A', 1) == counts('A', 2) == ''
    query(f"update {RATE} set window_started_at=clock_timestamp()-interval '61 minutes' "
          f"where scope_hash='{digest(0, 'A')}';")
    assert query(ROLE + admit(2, 'A', False)) == 't' and counts('A') == '1'
    assert counts('B') == '13'
    query("update caissa_quota_private.receipts set created_at=clock_timestamp()-interval '49 hours';"
          "update caissa_quota_private.aliases set touched_at=clock_timestamp()-interval '49 hours';"
          f"update {RATE} set window_started_at=clock_timestamp()-interval '49 hours',"
          "updated_at=clock_timestamp()-interval '49 hours';")
    assert query(ROLE + admit(2, 'expired', False)) == 't'
    assert query("select count(*) from caissa_quota_private.receipts") == '1'
    assert query("select count(*) from caissa_quota_private.aliases") == '0'
    assert counts('A') == counts('B') == ''
    print(json.dumps(dict(rlsTables=3, rotations=2, simulatedWait=True, uniqueParallel=16,
                          admitted=3, copiesOfReceipt=12, charged=1, mixedSecond=12,
                          admittedSecond=2, isolation=True, recovery=True, expiry=True, v1Denied=True)))


def main():
    assert ' 17.' in run(['initdb', '--version'])
    with tempfile.TemporaryDirectory(prefix='caissa-quota-') as temp:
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
            install()
            ENV['CAISSA_DISPOSABLE_DB'] = str(db)
            print(run(['node', 'account-quota-loopback.mjs']), flush=True)
            rehearse()
        finally:
            run(['pg_ctl', '-D', db, '-w', '-m', 'fast', 'stop'])


if __name__ == '__main__':
    main()

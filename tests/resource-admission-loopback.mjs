// Invoke only from the ephemeral PG17 harness.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import pg from 'pg';
import { claimResource } from '../api/_lib/resource-admission.js';

assert.equal(process.env.PGHOST, '127.0.0.1');
assert.match(process.env.CAISSA_DISPOSABLE_DB || '', /caissa-admission-[^/\\]+[/\\]db$/);
const owner = new pg.Client({ host: '127.0.0.1', ssl: false });
const pool = new pg.Pool({ host: '127.0.0.1', ssl: false, max: 8, options: '-c role=service_role' });
const sql = file => readFileSync(new URL('../supabase/rehearsals/' + file + '.sql', import.meta.url), 'utf8');
const key = randomBytes(32).toString('base64url');
const env = { CAISSA_SHARED_ADMISSION_MODE: 'enforced', CAISSA_SHARED_ADMISSION_KEY: key };
const tag = createHmac('sha256', key).update('caissa-admission-key:v1').digest('hex');
const rpc = async (name, args) => {
    assert.match(name, /^caissa_(claim|release)_resource_s004$/);
    const named = Object.keys(args).map((field, i) => field + ' => $' + (i + 1));
    const { rows } = await pool.query('select public.' + name + '(' + named.join(',') + ') as result', Object.values(args));
    return { data: rows[0].result };
};
const admit = (who, rpm = 12, group = 'scanner') =>
    claimResource(group, who, rpm, { env, getDatabase: () => ({ rpc }) });
const parallel = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const privateSchema = 'caissa_admission_private.';
const account = randomUUID(), other = randomUUID();

await owner.connect();
try {
    const dir = (await owner.query('show data_directory')).rows[0].data_directory;
    assert.equal(resolve(dir), resolve(process.env.CAISSA_DISPOSABLE_DB));
    await owner.query('create role service_role nologin bypassrls; create role anon nologin; create role authenticated nologin;');
    assert.equal((await pool.query('select current_user')).rows[0].current_user, 'service_role');
    await owner.query('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
    await owner.query(sql('caissa_shared_admission_s004'));
    await owner.query('insert into ' + privateSchema + "policy values ('scanner',$1,3,100),('library',$1,8,3),('lichess',$1,8,12)", [tag]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
        await owner.query('set role ' + role);
        await assert.rejects(owner.query('select * from ' + privateSchema + 'lease'), /permission denied/);
        if (role !== 'service_role') {
            await assert.rejects(owner.query('select public.caissa_claim_resource_s004(null,null,null,null,null)'), /permission denied/);
            await assert.rejects(owner.query('select public.caissa_release_resource_s004(null,null)'), /permission denied/);
        }
        await owner.query('reset role');
    }
    const burst = await parallel(16, i => admit('client-' + i));
    assert.equal(burst.filter(v => v.allowed).length, 3);
    assert.equal(burst.filter(v => !v.allowed && v.retry === 1).length, 13);
    await Promise.all(burst.filter(v => v.allowed).flatMap(v => [v.release(), v.release()]));
    for (let i = 0; i < 2; i++) {
        const resource = await admit(account, 2);
        assert.equal(resource.allowed, true);
        await resource.release();
    }
    assert.equal((await admit(account, 2)).status, 429);
    assert.equal((await admit(other, 2)).allowed, true);
    const rolling = await parallel(10, i => admit('lab-' + i, 12, 'library'));
    assert.equal(rolling.filter(r => r.allowed).length, 3);
    assert.equal(rolling.filter(r => r.status === 429).length, 7);
    await owner.query("update caissa_admission_private.lease set admitted=clock_timestamp()-interval '6 minutes'");
    assert.equal((await admit(account, 2)).allowed, true);
    await owner.query("update caissa_admission_private.policy set tag=repeat('0',64) where pool='scanner'");
    assert.equal((await admit(account)).status, 503);
    console.log(JSON.stringify({ sharedAdmission: true, separateConnections: pool.totalCount,
        calls: 16, concurrentAllowed: 3, globalPerMinute: 3, perAccount: 2, expirySimulated: true, failClosed: true }));

    const base = readFileSync(new URL('../supabase-schema-v2.sql', import.meta.url), 'utf8');
    await owner.query('create table users(id uuid primary key);' +
        base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS library_positions'), base.indexOf('-- Sync log (audit trail)')));
    await owner.query('insert into users values ($1),($2)', [account, other]);
    await owner.query('grant select,insert,update,delete on library_positions,library_collections to service_role');
    await pool.query("insert into library_collections(user_id,local_id,name) values ($1,'initial','test')", [account]);
    await owner.query("set caissa.rehearsal_library_rows='4';set caissa.rehearsal_library_bytes='4800'");
    await owner.query(sql('caissa_library_quota_s004'));
    const usage = async () => (await owner.query('select item_count::int, size_bytes::int from ' + privateSchema +
        'library_usage where owner_id = $1', [account])).rows[0];
    const initial = await usage();
    assert.equal(initial.item_count, 1);
    const results = await parallel(12, async i => {
        try {
            await pool.query("insert into library_positions(user_id,local_id,fen) values ($1,$2,'empty')", [account, String(i)]);
            return true;
        } catch (err) {
            assert.match(err.message, /LIBRARY_QUOTA_EXCEEDED/);
            return false;
        }
    });
    assert.equal(results.filter(Boolean).length, 3);
    const filled = await usage();
    assert.equal(filled.item_count, 4);
    await assert.rejects(pool.query("update library_collections set name=repeat('♜',1800) where user_id=$1", [account]),
        /LIBRARY_QUOTA_EXCEEDED/);
    assert.deepEqual(await usage(), filled);
    await assert.rejects(pool.query('update library_collections set user_id=$1 where user_id=$2', [other, account]),
        /LIBRARY_OWNER_IMMUTABLE/);
    await pool.query("insert into library_positions(user_id,local_id,fen) values ($1,'0','empty')", [other]);
    await pool.query('delete from library_positions where user_id=$1', [account]);
    assert.deepEqual(await usage(), initial);
    await owner.query('begin');
    await owner.query('delete from library_collections where user_id=$1', [account]);
    assert.equal(await usage(), undefined);
    await owner.query('rollback');
    assert.deepEqual(await usage(), initial);
    console.log(JSON.stringify({ library: true, historicalRows: 1, simultaneousWrites: 12, admitted: 3,
        rejected: 9, crossAccountDenied: true, byteCeiling: true, rollback: true }));
} finally {
    await pool.end();
    await owner.end();
}

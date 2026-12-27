// Called only by scripts/rehearse-account-quota.py in its disposable PG17 cluster.
// Real route, parameterized SQL via pg. Clerk, ownership and payloads are synthetic.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';
import { createRouteHandler } from '../api/_lib/account-control.js';

assert.equal(process.env.PGHOST, '127.0.0.1');
assert.match(process.env.CAISSA_DISPOSABLE_DB || '', /caissa-quota-[^/\\]+[/\\]db$/);
const client = new pg.Client({ host: '127.0.0.1', ssl: false });
const key = () => randomBytes(32).toString('base64url');
const modern = () => ['sb', 'secret', key()].join('_');
const legacy = [Buffer.from('{"alg":"HS256"}').toString('base64url'),
    Buffer.from('{"role":"service_role"}').toString('base64url'), key()].join('.');
const mac = (k, s = 'caissa-account-quota-key:v2') => createHmac('sha256', k).update(s).digest('hex');
const quota = key(), confirmation = key(), operation = randomUUID();
const old = { CAISSA_ACCOUNT_CONTROL_MODE: 'staging', CAISSA_IDENTITY_OWNERSHIP_MODE: 'enforced',
    SUPABASE_URL: 'https://aqizagaskicotorfpwfn.supabase.co', SUPABASE_SERVICE_ROLE_KEY: legacy };
const bridge = { ...old, SUPABASE_SECRET_KEY: modern(), CAISSA_ACCOUNT_QUOTA_KEY: quota,
    CAISSA_ACCOUNT_QUOTA_PREVIOUS_KEY: 'legacy', CAISSA_ACCOUNT_CONFIRMATION_KEY: confirmation };
const stable = { ...bridge, SUPABASE_SERVICE_ROLE_KEY: undefined, SUPABASE_SECRET_KEY: modern(),
    CAISSA_ACCOUNT_QUOTA_PREVIOUS_KEY: undefined, CAISSA_SUPABASE_KEY_MODE: 'modern' };
let lost = false;
const db = {
    async rpc(name, args) {
        if (name === 'prepare_caissa_account_control') {
            return { data: { operation_id: operation, operation_status: 'PREPARED' } };
        }
        assert.match(name, /^consume_caissa_account_control_rate_limit(_v2)?$/);
        const params = Object.keys(args).map((field, i) => {
            assert.match(field, /^p_[a-z_]+$/);
            return field + ' => $' + (i + 1);
        });
        await client.query('set local role service_role');
        const result = await client.query('select public.' + name + '(' + params.join(',') + ') as allowed',
            Object.values(args));
        await client.query('reset role');
        if (lost && args.p_bucket === 'export') {
            lost = false;
            return { status: 0, error: { message: 'response lost after SQL' } };
        }
        return { data: result.rows[0].allowed };
    }
};

async function request(env, route = 'exportData', userId = 'A', sessionId = 'session') {
    const handler = createRouteHandler(route, {
        env, getSupabase: () => db,
        verifyAuth: async () => ({ authenticated: true, userId, sessionId, authority: 'legacy_development',
            tokenId: 'synthetic', factorVerificationAge: [0, -1] }),
        verifyActiveClerkSession: async () => ({ authenticated: true }),
        resolveIdentityOwnership: async () => ({ ok: true, userId, bindingId: 'binding' }),
        streamAccountExport: async ({ res }) => res.status(200).json({ synthetic: true })
    });
    const res = { setHeader() {}, status(v) { this.code = v; return this; }, json(v) { this.body = v; } };
    await handler({ method: 'POST', headers: { 'content-type': 'application/json',
        origin: 'https://www.caissa-chess.org', 'idempotency-key': operation }, body: { confirmation: 'RESET' } }, res);
    return res;
}

await client.connect();
try {
    const dir = (await client.query('show data_directory')).rows[0].data_directory;
    assert.equal(resolve(dir), resolve(process.env.CAISSA_DISPOSABLE_DB));
    await client.query('begin');
    assert.equal((await request(old)).code, 200);
    assert.equal((await request(old)).code, 200);
    await client.query('select caissa_quota_private.begin_rotation($1,$2)', [mac(legacy), mac(quota)]);
    lost = true;
    assert.equal((await request(bridge)).code, 200);
    assert.equal(lost, false);
    assert.equal((await request(old)).code, 429);
    const pending = await request(bridge, 'prepareReset');
    assert.equal(pending.code, 201);
    await client.query('select caissa_quota_private.mark_drained($1)', [mac(quota)]);
    assert.equal((await request(bridge, 'exportData', 'B')).code, 200);
    await client.query("update caissa_quota_private.rotation set drained_at=now()-interval '25 hours'");
    await client.query('select caissa_quota_private.finish_rotation($1)', [mac(quota)]);
    assert.equal((await request(stable, 'exportData', 'A', 'second')).code, 429);
    const retry = await request(stable, 'prepareReset');
    assert.equal(retry.code, 201);
    assert.ok(pending.body.confirmationToken);
    assert.equal(pending.body.confirmationToken, retry.body.confirmationToken);
    const check = await client.query("select scope_hash, attempts from public.caissa_account_control_rate_limits where bucket='export'");
    assert.deepEqual(Object.fromEntries(check.rows.map(r => [r.scope_hash, r.attempts])),
        { [mac(legacy, 'account-control:A')]: 5, [mac(legacy, 'account-control:B')]: 1 });
    assert.equal((await request({ ...stable, CAISSA_ACCOUNT_QUOTA_KEY: key() })).code, 503);
    console.log(JSON.stringify({ handlerToPostgres: true, lostResponse: true, identityChange: true,
        attemptsA: 5, attemptsB: 1, confirmationStable: true, wrongGeneration: 503 }));
} finally {
    await client.query('rollback');
    await client.end();
}

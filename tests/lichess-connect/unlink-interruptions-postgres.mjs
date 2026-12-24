import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import pg from 'pg';

const lab = {
    host: '127.0.0.1', port: Number(process.env.CAISSA_HFX003_TEST_PORT || 45439),
    user: 'postgres', database: 'caissa_hfx_next', statement_timeout: 5000
};

// The child exits without a graceful disconnect after each durable boundary.
// No provider, real tokens or live OAuth accounts are involved.
const interrupt = `
    const { Client } = require('pg');
    const [config, owner, account, op, phase] = process.argv.slice(1);
    const client = new Client(JSON.parse(config));
    (async () => {
        await client.connect();
        await client.query('set role service_role');
        await client.query("select public.caissa_lichess_policy_begin($1,$2,1,$3,repeat('a',64),repeat('b',64),$4)",
            [owner, account, op, { ciphertext: 'fixture', iv: 'iv', tag: 'tag' }]);
        if (phase !== 'before-intent') {
            await client.query("update public.caissa_lichess_connections set unlink_previous_status='revoked' where clerk_user_id=$1 and unlink_operation_id=$2", [owner, op]);
        }
        if (phase === 'after-checks') {
            await client.query("update public.caissa_lichess_connections set unlink_checks_at=clock_timestamp() where clerk_user_id=$1 and unlink_operation_id=$2", [owner, op]);
        }
        process.exit(71);
    })().catch(error => { console.error(error.message); process.exit(1); });
`;

for (const phase of ['before-intent', 'uncertain-revocation', 'after-checks']) {
    test('PostgreSQL keeps exclusive Lichess ownership across process exit ' + phase, async () => {
        const marker = randomUUID().replaceAll('-', '');
        const owner = 'user_A' + marker;
        const other = 'user_B' + marker;
        const account = 'qa' + marker;
        const operation = randomUUID();
        const retry = randomUUID();
        const db = new pg.Client(lab);
        await db.connect();
        const link = (user, version) => db.query(
            "select public.caissa_lichess_link_connection($1,$2,$2,'cipher','iv','tag',array['board:play'],null,'{}',$3,clock_timestamp())",
            [user, account, version]);
        const state = async () => (await db.query(
            'select status,version,lichess_user_id,unlink_verifier,unlink_checks_at from public.caissa_lichess_connections where clerk_user_id=$1',
            [owner])).rows[0];
        const finish = (user, op, release) => db.query(
            'select public.caissa_lichess_policy_finish($1,$2,$3)', [user, op, release]);
        const claim = (user, version) => db.query(`update public.caissa_lichess_connections
            set unlink_operation_id=$1, unlink_started_at=clock_timestamp()
            where clerk_user_id=$2 and version=$3 and status='unlinking' and unlink_operation_id=$4
            and unlink_started_at <= clock_timestamp() - interval '120 seconds'`, [retry, user, version, operation]);
        try {
            await db.query('set role service_role');
            await link(owner, 0);
            const child = spawnSync(process.execPath, ['-e', interrupt, JSON.stringify(lab), owner, account, operation, phase],
                { encoding: 'utf8', timeout: 12000 });
            assert.equal(child.status, 71, child.stderr);
            const held = await state();
            assert.equal(held.status, 'unlinking');
            assert.equal(held.lichess_user_id, account);
            assert.ok(held.unlink_verifier);
            assert.equal(Boolean(held.unlink_checks_at), phase === 'after-checks');
            await assert.rejects(link(other, 0), { message: 'LICHESS_ACCOUNT_ALREADY_LINKED' });
            for (const release of [true, false]) {
                await assert.rejects(finish(other, operation, release), { message: 'LICHESS_UNLINK_STATE_CONFLICT' });
            }
            assert.equal((await claim(owner, held.version)).rowCount, 0);
            await db.query(`update public.caissa_lichess_connections
                set unlink_started_at=clock_timestamp()-interval '121 seconds',
                    unlink_checks_at=unlink_checks_at-interval '121 seconds' where clerk_user_id=$1`, [owner]);
            assert.equal((await claim(other, held.version)).rowCount, 0);
            assert.equal((await claim(owner, held.version)).rowCount, 1);
            await assert.rejects(finish(owner, operation, true), { message: 'LICHESS_UNLINK_STATE_CONFLICT' });
            await assert.rejects(finish(owner, retry, true), { message: 'LICHESS_UNLINK_CHECKS_EXPIRED' });
            await finish(owner, retry, false);
            const restored = await state();
            assert.equal(restored.status, phase === 'before-intent' ? 'connected' : 'revoked');
            assert.equal(restored.lichess_user_id, account);
            assert.equal(restored.unlink_verifier, null);
            await assert.rejects(link(other, 0), { message: 'LICHESS_ACCOUNT_ALREADY_LINKED' });
            if (phase === 'before-intent') {
                await assert.rejects(link(owner, restored.version), { message: 'LICHESS_STALE_OAUTH_CALLBACK' });
            } else {
                await link(owner, restored.version);
            }
            assert.equal((await state()).status, 'connected');
        } finally {
            await db.query('reset role');
            await db.query('delete from public.caissa_lichess_connections where clerk_user_id=any($1)', [[owner, other]]);
            await db.end();
        }
    });
}

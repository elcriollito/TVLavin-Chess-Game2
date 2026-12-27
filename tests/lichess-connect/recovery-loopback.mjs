// Run only through scripts/rehearse-lichess-recovery.py in a disposable PG17 cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';
import { createLichessStore } from '../../api/_lib/lichess-store.js';

// Narrow adapter for the four SQL operations used by the actual store. All
// values are parameters, and identifiers come only from local application code.
function adapter(client) {
    const identifier = name => {
        assert.match(name, /^[a-z_]+$/u);
        return name;
    };
    async function run(statement, params, unwrap = false) {
        try {
            const { rows } = await client.query(statement, params);
            assert.ok(rows.length <= 1);
            return { data: unwrap ? rows[0].value : rows[0] || null };
        } catch (error) {
            if (error instanceof assert.AssertionError) throw error;
            return { error };
        }
    }
    return {
        rpc(name, args) {
            assert.ok(['caissa_lichess_link_connection', 'caissa_lichess_policy_begin',
                'caissa_lichess_policy_finish'].includes(name));
            const slots = Object.keys(args).map((k, i) => identifier(k) + ' => $' + (i + 1));
            return run('select public.' + name + '(' + slots.join(',') + ') as value', Object.values(args), true);
        },
        from(table) {
            assert.ok(['caissa_lichess_connections', 'caissa_lichess_oauth_transactions'].includes(table));
            const params = [];
            const filters = [];
            let update;
            let selection = '*';
            const slot = value => '$' + params.push(value);
            const target = 'public.' + table;
            return {
                select(s) {
                    selection = s === '*' ? s : s.split(',').map(k => identifier(k.trim())).join(',');
                    return this;
                },
                eq(k, v) { filters.push(identifier(k) + '=' + slot(v)); return this; },
                neq(k, v) { filters.push(identifier(k) + '<>' + slot(v)); return this; },
                gt(k, v) { filters.push(identifier(k) + '>' + slot(v)); return this; },
                is(k, v) { assert.equal(v, null); filters.push(identifier(k) + ' is null'); return this; },
                insert(row) {
                    const fields = Object.keys(row).map(identifier);
                    const slots = Object.values(row).map(slot);
                    return run('insert into ' + target + '(' + fields.join(',') + ') values (' + slots.join(',') + ')', params);
                },
                update(row) {
                    update = Object.entries(row).map(([k, v]) => identifier(k) + '=' + slot(v)).join(',');
                    return this;
                },
                maybeSingle() {
                    assert.ok(filters.length);
                    const where = ' where ' + filters.join(' and ');
                    return run(update ? 'update ' + target + ' set ' + update + where + ' returning ' + selection
                        : 'select ' + selection + ' from ' + target + where, params);
                }
            };
        }
    };
}

test('OAuth, release and fresh reassignment respect identity, reservations, revocation and archived games', async t => {
    const dir = process.env.CAISSA_LICHESS_TEST_DIRECTORY;
    assert.match(dir || '', /lichess-lab-[^/\\]+[/\\]db$/);
    assert.equal(process.env.PGHOST, '127.0.0.1');
    const client = new pg.Client({
        host: '127.0.0.1', user: 'postgres', port: Number(process.env.CAISSA_HFX003_TEST_PORT),
        database: 'caissa_hfx_next', ssl: false, statement_timeout: 5000
    });
    await client.connect();
    t.after(() => client.end());
    assert.equal(resolve((await client.query('show data_directory')).rows[0].data_directory), resolve(dir));
    await client.query('set role service_role');
    // Match the JSON representations returned by PostgREST.
    pg.types.setTypeParser(20, Number);
    pg.types.setTypeParser(1184, String);

    const env = { CAISSA_LICHESS_CONNECT_ENABLED: '1', CAISSA_LICHESS_UNLINK_ENABLED: '1',
        CAISSA_LICHESS_BASE_URL: 'https://fixture.invalid', CAISSA_BROWSER_ORIGINS: 'https://fixture.invalid',
        CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
    const config = await import('../../api/_lib/lichess-connect-config.js');
    assert.equal(config.lichessConnectConfig(env).unlinkEnabled, false);
    // This test process alone substitutes the disabled capability to exercise
    // the handler. No mutable application or deployment override is introduced.
    let permitUnlink = false;
    t.mock.module('../../api/_lib/lichess-connect-config.js', { namedExports: {
        ...config, lichessConnectConfig: () => ({ ...config.lichessConnectConfig(env), unlinkEnabled: permitUnlink })
    } });
    const { default: connect } = await import('../../api/lichess/connect.js');
    const store = createLichessStore({ db: adapter(client) });
    const grants = new Map();
    const codes = new Map();
    const a = 'user_Alpha', b = 'user_Beta';
    const fetchImpl = async (input, init) => {
        const path = new URL(input).pathname;
        if (path === '/api/token' && init.method === 'POST') {
            const code = new URLSearchParams(init.body).get('code');
            assert.ok(codes.has(code));
            const token = randomUUID();
            grants.set(token, codes.get(code));
            codes.delete(code);
            return Response.json({ access_token: token, token_type: 'Bearer', expires_in: 3600 });
        }
        if (path === '/api/token/test') return Response.json({ [init.body]: grants.get(init.body) ?? null });
        const token = init.headers.get('Authorization').slice(7);
        if (!grants.has(token)) return new Response(null, { status: 401 });
        if (path === '/api/account') {
            const { userId } = grants.get(token);
            return Response.json({ id: userId, username: userId });
        }
        if (path === '/api/token' && init.method === 'DELETE') {
            grants.delete(token);
            return new Response(null, { status: 204 });
        }
        if (path === '/api/challenge') return Response.json({ in: [], out: [] });
        if (path === '/api/account/playing') return Response.json({ nowPlaying: [] });
        throw new Error('Unexpected mock request');
    };
    async function call(owner, action, body = {}, sid = owner) {
        const method = action === 'status' ? 'GET' : action === 'disconnect' ? 'DELETE' : 'POST';
        const req = { query: { action }, method, body,
            headers: { origin: 'https://fixture.invalid', 'content-type': 'application/json', 'idempotency-key': randomUUID() } };
        const res = { setHeader() {}, status(code) { this.code = code; return this; }, end() {}, json(data) { this.body = data; } };
        await connect(req, res, { env, store, fetchImpl,
            authenticate: async () => ({ userId: owner, sessionId: sid, authenticated: true,
                factorVerificationAge: [0, -1], tokenId: 'synthetic' }),
            rateLimit: () => ({ allowed: true }), verifyActiveSession: async () => ({ authenticated: true }) });
        assert.equal(res.code, method === 'DELETE' ? 204 : 200, res.body?.code || 'expected a successful transport response');
        return res.body;
    }
    async function issue(owner, account, version) {
        const response = version === undefined ? await call(owner, 'start') : await call(owner, 'unlink', {
            confirmation: 'UNLINK', remoteMatchmakingAcknowledged: true, version
        });
        const url = new URL(response.authorizationUrl);
        const code = randomUUID();
        const scopes = url.searchParams.get('scope');
        assert.equal(scopes, version === undefined ? 'board:play' : 'challenge:read');
        codes.set(code, { userId: account, scopes });
        return { state: url.searchParams.get('state'), code };
    }
    const result = async (user, data, session) => (await call(user, 'callback', data, session)).result;
    const initial = await issue(a, 'alice');
    assert.equal(await result(b, initial), 'invalid_state');
    assert.equal(await result(a, initial), 'connected');
    assert.equal(await result(a, initial), 'invalid_state');
    await client.query("insert into public.caissa_external_games(clerk_user_id,provider,external_game_id,status,source_url) " +
        "values ($1,'lichess','abcdEF12','completed','https://lichess.org/abcdEF12')", [a]);
    assert.equal(await result(b, await issue(b, 'alice')), 'account_already_linked');
    assert.equal(await result(a, await issue(a, 'bob')), 'different_account_reserved');
    assert.equal(grants.size, 1);
    await client.query("update public.caissa_lichess_connections set token_expires_at=now()-interval '1 minute' " +
        'where clerk_user_id=$1', [a]);
    assert.equal((await call(a, 'status')).expired, true);
    await call(a, 'disconnect');
    await call(a, 'disconnect');
    assert.equal(grants.size, 0);
    assert.equal((await call(a, 'status')).associated, true);
    assert.equal((await call(a, 'status')).connected, false);
    assert.equal(await result(b, await issue(b, 'alice')), 'account_already_linked');
    assert.equal(await result(a, await issue(a, 'alice')), 'connected');
    assert.equal(grants.size, 1);
    permitUnlink = true;
    const { version } = await call(a, 'status');
    assert.equal(await result(a, await issue(a, 'alice', version), 'session_changed'), 'invalid_state');
    assert.equal(await result(a, await issue(a, 'bob', version)), 'unlink_different_account');
    assert.equal(grants.size, 1);
    const held = await issue(b, 'alice');
    assert.equal(await result(a, await issue(a, 'alice', version)), 'unlinked');
    assert.equal(grants.size, 0);
    assert.equal((await call(a, 'status')).associated, false);
    assert.equal(await result(b, held), 'connection_expired');
    assert.equal(grants.size, 0);
    assert.equal(await result(b, await issue(b, 'alice')), 'connected');
    assert.equal(await result(a, await issue(a, 'bob')), 'connected');
    assert.equal((await call(a, 'status')).account.id, 'bob');
    assert.equal((await call(b, 'status')).account.id, 'alice');
    assert.equal(grants.size, 2);
    assert.deepEqual((await client.query('select clerk_user_id from public.caissa_external_games')).rows,
        [{ clerk_user_id: a }]);
    assert.equal((await client.query("select 1 from public.caissa_lichess_unlink_events where lichess_user_id='alice'")).rowCount, 1);
});

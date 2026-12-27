import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import connect from '../../api/lichess/connect.js';
import board from '../../api/lichess/board.js';
import { lichessConnectConfig } from '../../api/_lib/lichess-connect-config.js';
import { createLichessProvider } from '../../js/lichess/lichess-provider.js';
import { encryptLichessSecret } from '../../api/_lib/lichess-crypto.js';

const env = {
    CAISSA_LICHESS_CONNECT_ENABLED: '1',
    CAISSA_LICHESS_BASE_URL: 'https://preview.example.test',
    CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64')
};
const owner = 'user_fixture_a';
const grant = 'synthetic_test_token';
const profile = { id: 'alice', username: 'Alice' };

function fixture({ profileResponse = profile, grantDetails = { userId: 'alice', scopes: 'board:play' },
    lifetime = 3600, active = true, writeFailure } = {}) {
    let transaction;
    const calls = [];
    const cipher = encryptLichessSecret(grant, 'token:' + owner + ':alice', env);
    const row = { status: 'connected', version: 5, lichess_user_id: 'alice', lichess_username: 'Alice',
        token_ciphertext: cipher.ciphertext, token_iv: cipher.iv, token_tag: cipher.tag };
    const store = {
        createTransaction: async value => { transaction = { ...value, connection_version: row.version }; },
        consumeTransaction: async (state, user) => {
            if (!transaction || state !== transaction.state_hash || user !== transaction.clerk_user_id) return null;
            const consumed = transaction;
            transaction = null;
            return consumed;
        },
        upsertConnection: async (value, options) => {
            calls.push('write');
            if (writeFailure) throw new Error(writeFailure);
            assert.equal(value.clerk_user_id, owner);
            assert.equal(value.lichess_user_id, 'alice');
            assert.equal(options.expectedVersion, row.version);
            Object.assign(row, value, { version: row.version + 1 });
        },
        connectionForUser: async () => row.status === 'connected' ? row : null,
        associationForUser: async () => row,
        disconnect: async () => { row.status = 'revoked'; row.version++; return row; }
    };
    const fetchImpl = async (url, req) => {
        const path = new URL(url).pathname;
        calls.push(path + ' ' + (req.method || 'GET'));
        if (path === '/api/token/test') {
            assert.ok(!req.headers.has('Authorization'));
            assert.equal(req.body, grant);
            return Response.json({ [grant]: grantDetails });
        }
        if (path === '/api/token' && req.method === 'POST') {
            return Response.json({ access_token: grant, token_type: 'Bearer', expires_in: lifetime });
        }
        assert.ok(req.headers.get('Authorization') === 'Bearer ' + grant);
        if (path === '/api/account') return Response.json(profileResponse);
        if (path === '/api/token' && req.method === 'DELETE') return new Response(null, { status: 204 });
        throw new Error('UNEXPECTED_PROVIDER_REQUEST');
    };
    async function call(action, method = 'POST', body = {}, sessionId = 'sess_a') {
        const req = { method, query: { action }, body, headers: {} };
        const res = { setHeader() {}, status(code) { this.code = code; return this; },
            json(data) { this.body = data; }, end() {} };
        await (action === 'ongoing' ? board : connect)(req, res, {
            env, store, fetchImpl, rateLimit: () => ({ allowed: true }),
            authenticate: async () => ({ authenticated: true, userId: owner, sessionId }),
            verifyActiveSession: async () => ({ authenticated: active, status: active ? 200 : 401 })
        });
        return res;
    }
    async function start() {
        const { body } = await call('start');
        return { state: new URL(body.authorizationUrl).searchParams.get('state'), code: 'test_code_one' };
    }
    return { call, start, row, store, calls };
}

test('Preview with missing or inconsistent origin cannot issue an OAuth URL for another deployment', () => {
    const preview = { VERCEL_ENV: 'preview' };
    for (const invalid of [{}, { VERCEL_URL: 'wrong.invalid' },
        { VERCEL_URL: 'qa.vercel.app', CAISSA_LICHESS_BASE_URL: 'https://www.caissa-chess.org' },
        { VERCEL_URL: 'qa.vercel.app', CAISSA_LICHESS_BASE_URL: 'https://user@qa.vercel.app' }]) {
        assert.equal(lichessConnectConfig({ ...preview, ...invalid }).redirectUri, '');
    }
});

test('authorization from another Clerk session of the same owner cannot complete OAuth', async () => {
    const h = fixture();
    const res = await h.call('callback', 'POST', await h.start(), 'sess_b');
    assert.equal(res.body.result, 'invalid_state');
    assert.deepEqual(h.calls, []);
});

test('a revoked Clerk session cannot exchange the code or persist a grant', async () => {
    const h = fixture({ active: false });
    const res = await h.call('callback', 'POST', await h.start());
    assert.equal(res.code, 401);
    assert.deepEqual(h.calls, []);
});

for (const [name, options] of [
    ['identity mismatch', { grantDetails: { userId: 'bob', scopes: 'board:play' } }],
    ['unexpected scope', { grantDetails: { userId: 'alice', scopes: 'board:play,challenge:read' } }],
    ['inconsistent profile', { profileResponse: { id: 'alice', username: 'Bob' } }],
    ['expired token', { lifetime: 0 }],
    ['expired introspection', { grantDetails: { userId: 'alice', scopes: 'board:play', expires: 5 } }]
]) {
    test('OAuth rejects ' + name + ' and retires the unpersisted grant', async () => {
        const h = fixture(options);
        const res = await h.call('callback', 'POST', await h.start());
        assert.notEqual(res.body.result, 'connected');
        assert.equal(h.calls.includes('write'), false);
        assert.equal(h.calls.at(-1), '/api/token DELETE');
    });
}

test('expired or corrupt expiry blocks Board before provider access while preserving ownership', async () => {
    for (const end of ['2024-01-01T00:00:00.000Z', 'invalid']) {
        const h = fixture();
        h.row.token_expires_at = end;
        const status = await h.call('status', 'GET');
        assert.deepEqual([status.body.connected, status.body.associated, status.body.expired], [false, true, true]);
        assert.equal((await h.call('ongoing', 'GET')).code, 401);
        assert.deepEqual(h.calls, []);
    }
});

test('a superseded Disconnect never reports successful disconnection of a new version', async () => {
    const h = fixture();
    h.store.disconnect = async () => null;
    assert.equal((await h.call('disconnect', 'DELETE')).code, 409);
    assert.equal(h.row.status, 'connected');
});

test('disconnect, reload, same-owner reconnect and replay keep one active association', async () => {
    const h = fixture();
    assert.equal((await h.call('disconnect', 'DELETE')).code, 204);
    assert.equal((await h.call('status', 'GET')).body.associated, true);
    const payload = await h.start();
    assert.equal((await h.call('callback', 'POST', payload)).body.result, 'connected');
    assert.equal((await h.call('callback', 'POST', payload)).body.result, 'invalid_state');
    assert.equal((await h.call('status', 'GET')).body.version, 7);
    assert.equal(h.calls.filter(x => x === 'write').length, 1);
});

test('a lost association write reply does not revoke a potentially committed credential', async () => {
    const h = fixture({ writeFailure: 'LICHESS_CONNECTION_WRITE_FAILED' });
    assert.equal((await h.call('callback', 'POST', await h.start())).body.result, 'connect_failed');
    assert.equal(h.calls.at(-1), 'write');
});

test('identity change aborts pending reads and prevents late unlink from dropping the new account', async t => {
    const pending = Promise.withResolvers();
    const opened = Promise.withResolvers();
    let n = 0;
    const provider = createLichessProvider({ tokenProvider: async () => 'fake',
        fetchImpl: async (url, init) => {
            if (url.endsWith('status')) return Response.json({ connected: true, account: { id: ++n === 1 ? 'a' : 'b' } });
            opened.resolve(init.signal);
            return pending.promise;
        } });
    t.after(() => provider.dispose());
    await provider.status();
    const unlinking = provider.unlink('test-access', 'request-id', 1);
    const signal = await opened.promise;
    provider.stop();
    await provider.status();
    pending.resolve(Response.json({ status: 'UNLINKED' }));
    await assert.rejects(unlinking, { name: 'AbortError' });
    assert.equal(signal.aborted, true);
    assert.equal(provider.account.id, 'b');
});

test('changing identity while a credential is pending prevents any request', async t => {
    const getToken = Promise.withResolvers();
    let calls = 0;
    const p = createLichessProvider({ tokenProvider: () => getToken.promise,
        fetchImpl: async () => { calls++; return Response.json({ connected: false }); } });
    t.after(() => p.dispose());
    const pending = p.status();
    p.stop();
    getToken.resolve('test');
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(calls, 0);
});

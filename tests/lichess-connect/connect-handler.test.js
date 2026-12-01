import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../../api/lichess/connect.js';
import { encryptLichessSecret, hashLichessState } from '../../api/_lib/lichess-crypto.js';

const key = Buffer.alloc(32, 9).toString('base64');
const env = { CAISSA_LICHESS_CONNECT_ENABLED: '1', CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: key,
    CAISSA_LICHESS_BASE_URL: 'https://preview.example.test', CAISSA_LICHESS_CLIENT_ID: 'preview.example.test' };
const auth = async () => ({ authenticated: true, userId: 'user_owner1' });

function response() {
    return { statusCode: 200, headers: {}, body: null, setHeader(key, value) { this.headers[key] = value; },
        status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; },
        end() { this.ended = true; return this; }, redirect(status, value) { this.statusCode = status; this.location = value; return this; } };
}

test('OAuth start binds a one-time transaction to the Clerk owner without exposing verifier or token', async () => {
    let transaction;
    const req = { method: 'POST', query: { action: 'start' }, headers: {}, body: { returnPath: '/online?network=lichess' } };
    const res = response();
    await handler(req, res, { env, authenticate: auth, rateLimit: () => ({ allowed: true }),
        store: { createTransaction: async row => { transaction = row; } } });
    assert.equal(res.statusCode, 200);
    const url = new URL(res.body.authorizationUrl);
    assert.equal(url.origin, 'https://lichess.org');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('scope'), 'board:play challenge:read challenge:write');
    assert.equal(Object.values(res.body).join(' ').includes(transaction.verifier_ciphertext), false);
    assert.equal(transaction.clerk_user_id, 'user_owner1');
    assert.match(transaction.state_hash, /^[a-f0-9]{64}$/);
});

test('OAuth callback consumes state, exchanges PKCE, verifies account, and encrypts the access token', async () => {
    const state = 'A'.repeat(43), verifier = 'B'.repeat(86), binding = `oauth:${hashLichessState(state)}`;
    const encryptedVerifier = encryptLichessSecret(verifier, binding, env);
    let saved;
    const store = {
        consumeTransaction: async hash => ({ state_hash: hash, clerk_user_id: 'user_owner1', return_path: '/online?network=lichess',
            verifier_ciphertext: encryptedVerifier.ciphertext, verifier_iv: encryptedVerifier.iv, verifier_tag: encryptedVerifier.tag }),
        upsertConnection: async row => { saved = row; }
    };
    const replies = [
        new Response(JSON.stringify({ token_type: 'Bearer', access_token: 'token_ABC12345', expires_in: 3600 }), { status: 200 }),
        new Response(JSON.stringify({ id: 'Alice', username: 'Alice', perfs: { rapid: { rating: 1720 } } }), { status: 200 })
    ];
    const req = { method: 'GET', query: { action: 'callback', state, code: 'CODE_12345678' }, headers: {} };
    const res = response();
    await handler(req, res, { env, store, authenticateBrowser: auth, fetchImpl: async () => replies.shift() });
    assert.equal(res.statusCode, 302);
    assert.match(res.location, /lichess=connected/u);
    assert.equal(saved.clerk_user_id, 'user_owner1');
    assert.equal(saved.lichess_user_id, 'alice');
    assert.equal(JSON.stringify(saved).includes('token_ABC12345'), false);
    assert.deepEqual(saved.profile.perfs.rapid, { rating: 1720, prov: false });
});

test('OAuth callback requires the same authenticated Clerk identity that started the link', async () => {
    const state = 'C'.repeat(43);
    let consumed = false, upstream = false;
    const res = response();
    await handler({ method: 'GET', query: { action: 'callback', state, code: 'CODE_12345678' }, headers: {} }, res, {
        env,
        authenticateBrowser: async () => ({ authenticated: true, userId: 'user_other2' }),
        store: { consumeTransaction: async () => { consumed = true; return {
            clerk_user_id: 'user_owner1', return_path: '/online?network=lichess'
        }; } },
        fetchImpl: async () => { upstream = true; }
    });
    assert.equal(consumed, true);
    assert.equal(upstream, false);
    assert.match(res.location, /lichess=identity_mismatch/u);
});

test('unauthenticated OAuth callback cannot consume a valid transaction', async () => {
    const state = 'D'.repeat(43);
    let consumed = false;
    const res = response();
    await handler({ method: 'GET', query: { action: 'callback', state, code: 'CODE_12345678' }, headers: {} }, res, {
        env,
        authenticateBrowser: async () => ({ authenticated: false, status: 401 }),
        store: { consumeTransaction: async () => { consumed = true; } }
    });
    assert.equal(consumed, false);
    assert.match(res.location, /lichess=auth_required/u);
});

test('invalid callback state fails before storage or upstream access', async () => {
    let touched = false;
    const res = response();
    await handler({ method: 'GET', query: { action: 'callback', state: '../bad', code: 'CODE_12345678' }, headers: {} }, res, {
        env, store: { consumeTransaction: async () => { touched = true; } }, fetchImpl: async () => { touched = true; }
    });
    assert.equal(touched, false);
    assert.match(res.location, /lichess=invalid_state/u);
});

test('unknown connect actions are rejected before authentication or rate-limit allocation', async () => {
    let touched = false;
    const res = response();
    await handler({ method: 'GET', query: { action: 'attacker-controlled-bucket' }, headers: {} }, res, {
        env,
        authenticate: async () => { touched = true; return { authenticated: true, userId: 'user_owner1' }; },
        rateLimit: () => { touched = true; return { allowed: true }; }
    });
    assert.equal(res.statusCode, 405);
    assert.equal(touched, false);
});

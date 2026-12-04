import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../../api/lichess/connect.js';
import { encryptLichessSecret, hashLichessState } from '../../api/_lib/lichess-crypto.js';
import { createLichessStore } from '../../api/_lib/lichess-store.js';

const key = Buffer.alloc(32, 9).toString('base64');
const env = { CAISSA_LICHESS_CONNECT_ENABLED: '1', CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: key,
    CAISSA_LICHESS_UNLINK_ENABLED: '1',
    CAISSA_LICHESS_BASE_URL: 'https://preview.example.test', CAISSA_LICHESS_CLIENT_ID: 'preview.example.test' };
const auth = async () => ({ authenticated: true, userId: 'user_owner1' });

function response() {
    return { statusCode: 200, headers: {}, body: null, setHeader(key, value) { this.headers[key] = value; },
        status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; },
        end() { this.ended = true; return this; }, redirect(status, value) { this.statusCode = status; this.location = value; return this; } };
}

test('OAuth start binds a one-time transaction to the Clerk owner without exposing verifier or token', async () => {
    let transaction;
    const req = { method: 'POST', query: { action: 'start' }, headers: {} };
    const res = response();
    await handler(req, res, { env, authenticate: auth, rateLimit: () => ({ allowed: true }),
        store: { createTransaction: async row => { transaction = row; } } });
    assert.equal(res.statusCode, 200);
    const url = new URL(res.body.authorizationUrl);
    assert.equal(url.origin, 'https://lichess.org');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('scope'), 'board:play');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://preview.example.test/api/lichess/callback');
    assert.equal(Object.values(res.body).join(' ').includes(transaction.verifier_ciphertext), false);
    assert.equal(transaction.clerk_user_id, 'user_owner1');
    assert.match(transaction.state_hash, /^[a-f0-9]{64}$/);
});

test('OAuth navigation returns to Lichess Connect without depending on the old Clerk cookie', async () => {
    const state = 'E'.repeat(43);
    const res = response();
    await handler({ method: 'GET', query: { action: 'callback', state, code: 'CODE_12345678' }, headers: {} }, res, {
        env, authenticate: () => assert.fail('GET must not authenticate or exchange the code'),
        store: { consumeTransaction: () => assert.fail('GET must not consume state') }
    });
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers['Referrer-Policy'], 'no-referrer');
    const next = new URL(res.location, 'https://preview.example.test');
    assert.equal(next.pathname, '/lichess');
    assert.equal(next.search, '');
    assert.equal(new URLSearchParams(next.hash.slice(1)).get('state'), state);
});

test('OAuth completion consumes owner-bound state, exchanges PKCE, verifies account, and encrypts the access token', async () => {
    const state = 'A'.repeat(43), verifier = 'B'.repeat(86), binding = `oauth:${hashLichessState(state)}`;
    const encryptedVerifier = encryptLichessSecret(verifier, binding, env);
    let saved;
    const store = {
        consumeTransaction: async (hash, owner) => {
            assert.equal(hash, hashLichessState(state));
            assert.equal(owner, 'user_owner1');
            return { clerk_user_id: owner, verifier_ciphertext: encryptedVerifier.ciphertext,
                verifier_iv: encryptedVerifier.iv, verifier_tag: encryptedVerifier.tag };
        },
        upsertConnection: async row => { saved = row; }
    };
    const replies = [
        new Response(JSON.stringify({ token_type: 'Bearer', access_token: 'token_ABC12345', expires_in: 3600 }), { status: 200 }),
        new Response(JSON.stringify({ id: 'Alice', username: 'Alice', perfs: { rapid: { rating: 1720 } } }), { status: 200 })
    ];
    const req = { method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, code: 'CODE_12345678' } };
    const res = response();
    await handler(req, res, { env, store, authenticate: auth, fetchImpl: async (url, options) => {
        if (new URL(url).pathname === '/api/token') {
            const exchange = new URLSearchParams(options.body);
            assert.equal(exchange.get('redirect_uri'), 'https://preview.example.test/api/lichess/callback');
            assert.equal(exchange.get('code_verifier'), verifier);
        }
        return replies.shift();
    } });
    assert.deepEqual(res.body, { result: 'connected' });
    assert.equal(saved.clerk_user_id, 'user_owner1');
    assert.equal(saved.lichess_user_id, 'alice');
    assert.equal(JSON.stringify(saved).includes('token_ABC12345'), false);
    assert.deepEqual(saved.profile.perfs.rapid, { rating: 1720, prov: false });
});

test('OAuth callback requires the same authenticated Clerk identity that started the link', async () => {
    const state = 'C'.repeat(43);
    let upstream = false;
    const res = response();
    await handler({ method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, code: 'CODE_12345678' } }, res, {
        env,
        authenticate: async () => ({ authenticated: true, userId: 'user_other2' }),
        store: { consumeTransaction: async (hash, owner) => {
            assert.equal(hash, hashLichessState(state));
            assert.equal(owner, 'user_other2');
            return null;
        } },
        fetchImpl: async () => { upstream = true; }
    });
    assert.equal(upstream, false);
    assert.deepEqual(res.body, { result: 'invalid_state' });
});

test('unauthenticated OAuth callback cannot consume a valid transaction', async () => {
    const state = 'D'.repeat(43);
    let consumed = false;
    const res = response();
    await handler({ method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, code: 'CODE_12345678' } }, res, {
        env,
        authenticate: async () => ({ authenticated: false, status: 401 }),
        store: { consumeTransaction: async () => { consumed = true; } }
    });
    assert.equal(consumed, false);
    assert.equal(res.statusCode, 401);
});

test('OAuth cancellation consumes only the signed-in owner transaction and never contacts Lichess', async () => {
    const state = 'F'.repeat(43);
    const res = response();
    await handler({ method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, error: 'access_denied' } }, res, {
        env, authenticate: auth,
        store: { consumeTransaction: async (hash, owner) => {
            assert.equal(hash, hashLichessState(state));
            assert.equal(owner, 'user_owner1');
            return { clerk_user_id: owner };
        } },
        fetchImpl: () => assert.fail('Cancellation must not contact Lichess')
    });
    assert.deepEqual(res.body, { result: 'cancelled' });
});

test('expired, cross-account and replayed states cannot pass the atomic store filters', async () => {
    const state = 'G'.repeat(43);
    const row = {
        state_hash: hashLichessState(state), clerk_user_id: 'user_owner1',
        consumed_at: null, expires_at: new Date(Date.now() - 60_000).toISOString()
    };
    const db = {
        from(table) {
            assert.equal(table, 'caissa_lichess_oauth_transactions');
            return {
                update(values) {
                    const filters = [];
                    return {
                        eq(key, value) { filters.push(() => row[key] === value); return this; },
                        is(key, value) { return this.eq(key, value); },
                        gt(key, value) { filters.push(() => row[key] > value); return this; },
                        select() { return this; },
                        async maybeSingle() {
                            if (!filters.every(filter => filter())) return { data: null };
                            Object.assign(row, values);
                            return { data: { ...row } };
                        }
                    };
                }
            };
        }
    };
    const store = createLichessStore({ db });
    async function finish(authenticate = auth) {
        const res = response();
        await handler({ method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, error: 'access_denied' } }, res, {
            env, authenticate, store, rateLimit: () => ({ allowed: true }),
            fetchImpl: () => assert.fail('Cancellation must not contact Lichess')
        });
        return res.body.result;
    }
    assert.equal(await finish(), 'invalid_state');
    assert.equal(row.consumed_at, null);
    row.expires_at = new Date(Date.now() + 60_000).toISOString();
    assert.equal(await finish(async () => ({ authenticated: true, userId: 'user_other2' })), 'invalid_state');
    assert.equal(row.consumed_at, null);
    assert.equal(await finish(), 'cancelled');
    assert.equal(await finish(), 'invalid_state');
});

test('invalid callback state fails before storage or upstream access', async () => {
    let touched = false;
    const res = response();
    await handler({ method: 'GET', query: { action: 'callback', state: '../bad', code: 'CODE_12345678' }, headers: {} }, res, {
        env, store: { consumeTransaction: async () => { touched = true; } }, fetchImpl: async () => { touched = true; }
    });
    assert.equal(touched, false);
    assert.match(res.location, /connection=invalid_state/u);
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

test('a cross-account unique conflict is reported specifically and the orphan OAuth token is revoked', async () => {
    const state = 'H'.repeat(43), verifier = 'I'.repeat(86);
    const encryptedVerifier = encryptLichessSecret(verifier, `oauth:${hashLichessState(state)}`, env);
    let revoked = false;
    const res = response();
    await handler({ method: 'POST', query: { action: 'callback' }, headers: {}, body: { state, code: 'CODE_12345678' } }, res, {
        env, authenticate: auth, rateLimit: () => ({ allowed: true }),
        store: {
            consumeTransaction: async () => ({
                clerk_user_id: 'user_owner1', verifier_ciphertext: encryptedVerifier.ciphertext,
                verifier_iv: encryptedVerifier.iv, verifier_tag: encryptedVerifier.tag,
                connection_version: 0, created_at: new Date().toISOString()
            }),
            upsertConnection: async () => { throw Object.assign(new Error('LICHESS_ACCOUNT_ALREADY_LINKED'), { code: 'LICHESS_ACCOUNT_ALREADY_LINKED' }); }
        },
        fetchImpl: async (url, options = {}) => {
            const path = new URL(url).pathname;
            if (path === '/api/token' && options.method === 'POST') {
                return new Response(JSON.stringify({ access_token: 'token_CONFLICT123' }), { status: 200 });
            }
            if (path === '/api/account') return new Response(JSON.stringify({ id: 'Alice', username: 'Alice' }), { status: 200 });
            if (path === '/api/token' && options.method === 'DELETE') {
                revoked = true; return new Response(null, { status: 204 });
            }
            assert.fail(`Unexpected Lichess request: ${path}`);
        }
    });
    assert.deepEqual(res.body, { result: 'account_already_linked' });
    assert.equal(revoked, true);
});

test('status exposes a disconnected reserved association so its owner can unlink it', async () => {
    const res = response();
    await handler({ method: 'GET', query: { action: 'status' }, headers: {} }, res, {
        env, authenticate: auth, rateLimit: () => ({ allowed: true }),
        store: { associationForUser: async () => ({
            status: 'revoked', lichess_user_id: 'alice', lichess_username: 'Alice', profile: {}
        }) }
    });
    assert.equal(res.body.connected, false);
    assert.equal(res.body.associated, true);
    assert.equal(res.body.account.username, 'Alice');
});

function unlinkRequest(overrides = {}) {
    return {
        method: 'POST', query: { action: 'unlink' },
        headers: {
            origin: 'https://www.caissa-chess.org', 'sec-fetch-site': 'same-origin',
            'content-type': 'application/json', 'idempotency-key': '40000000-0000-4000-8000-000000000003',
            ...(overrides.headers || {})
        },
        body: overrides.body || { confirmation: 'UNLINK', version: 1 }
    };
}

function unlinkAuth(overrides = {}) {
    return async () => ({ authenticated: true, userId: 'user_owner1', sessionId: 'sess_owner1',
        tokenId: 'jwt_recent', factorVerificationAge: [0, -1], authority: 'legacy_development', ...overrides });
}

function unlinkFixture({ games = '', revokeStatus = 204 } = {}) {
    const encrypted = encryptLichessSecret('token_UNLINK123', 'token:user_owner1:alice', env);
    const calls = [];
    const store = {
        beginUnlink: async input => {
            calls.push(['begin', input]);
            return { status: 'READY', operation_id: '50000000-0000-4000-8000-000000000005',
                lichess_user_id: 'alice', lichess_username: 'Alice', token_ciphertext: encrypted.ciphertext,
                token_iv: encrypted.iv, token_tag: encrypted.tag };
        },
        cancelUnlink: async (...args) => { calls.push(['cancel', ...args]); return true; },
        completeUnlink: async (...args) => { calls.push(['complete', ...args]); return { status: 'UNLINKED' }; }
    };
    const fetchImpl = async (url, options = {}) => {
        const parsed = new URL(url);
        if (parsed.pathname === '/api/account/playing') {
            calls.push(['games', parsed.search]); return Response.json({ nowPlaying: games ? [JSON.parse(games)] : [] });
        }
        if (parsed.pathname === '/api/account') {
            calls.push(['verify-revoked']); return new Response(null, { status: 401 });
        }
        if (parsed.pathname === '/api/token' && options.method === 'DELETE') {
            calls.push(['revoke']); return new Response(null, { status: revokeStatus });
        }
        assert.fail(`Unexpected Lichess request: ${parsed.pathname}`);
    };
    return { store, calls, fetchImpl };
}

test('recently reverified owner can unlink after active-game check and token revocation', async () => {
    const fixture = unlinkFixture();
    const res = response();
    await handler(unlinkRequest(), res, { env, authenticate: unlinkAuth(), rateLimit: () => ({ allowed: true }),
        verifyActiveSession: async () => ({ authenticated: true }), ...fixture });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { status: 'UNLINKED' });
    assert.deepEqual(fixture.calls.map(call => call[0]), ['begin', 'games', 'revoke', 'verify-revoked', 'complete']);
    assert.equal(fixture.calls[0][1].clerkUserId, 'user_owner1');
});

test('active correspondence or live games cancel unlink without revoking authorization', async () => {
    const fixture = unlinkFixture({ games: '{"id":"abcdEF12","status":"started"}\n' });
    const res = response();
    await handler(unlinkRequest(), res, { env, authenticate: unlinkAuth(), rateLimit: () => ({ allowed: true }),
        verifyActiveSession: async () => ({ authenticated: true }), ...fixture });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'LICHESS_ACTIVE_GAMES_PREVENT_UNLINK');
    assert.deepEqual(fixture.calls.map(call => call[0]), ['begin', 'games', 'cancel']);
});

test('revocation failure leaves the unlink reservation recoverable and does not release the account', async () => {
    const fixture = unlinkFixture({ revokeStatus: 503 });
    const res = response();
    await handler(unlinkRequest(), res, { env, authenticate: unlinkAuth(), rateLimit: () => ({ allowed: true }),
        verifyActiveSession: async () => ({ authenticated: true }), ...fixture });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'LICHESS_REVOCATION_FAILED');
    assert.deepEqual(fixture.calls.map(call => call[0]), ['begin', 'games', 'revoke']);
});

test('unlink rejects stale reverification, foreign origins, and client-supplied owner fields before effects', async () => {
    for (const [request, authenticate, expected] of [
        [unlinkRequest(), unlinkAuth({ factorVerificationAge: [6, -1] }), 'REVERIFICATION_REQUIRED'],
        [unlinkRequest({ headers: { origin: 'https://attacker.example' } }), unlinkAuth(), null],
        [unlinkRequest({ body: { confirmation: 'UNLINK', version: 1, userId: 'user_other2' } }), unlinkAuth(), 'OWNER_FIELD_FORBIDDEN']
    ]) {
        let touched = false;
        const res = response();
        await handler(request, res, { env, authenticate, rateLimit: () => ({ allowed: true }),
            verifyActiveSession: async () => ({ authenticated: true }),
            store: { beginUnlink: async () => { touched = true; } } });
        assert.equal(res.statusCode >= 400, true);
        if (expected) assert.equal(res.body.code, expected);
        assert.equal(touched, false);
    }
});

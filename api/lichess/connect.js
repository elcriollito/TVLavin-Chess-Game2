import crypto from 'node:crypto';
import { authenticateRequest, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { createActiveClerkSessionVerifier, freshReverification } from '../_lib/account-control.js';
import { checkRateLimit } from '../_lib/rate-limit.js';
import { createLichessClient, formBody, readLichessJson } from '../_lib/lichess-client.js';
import { lichessConnectConfig, publicLichessCapabilities } from '../_lib/lichess-connect-config.js';
import {
    createPkceMaterial, decryptLichessSecret, encryptLichessSecret, hashLichessState, lichessCryptoReady
} from '../_lib/lichess-crypto.js';
import { createLichessStore } from '../_lib/lichess-store.js';
import returnToLichess, { OAUTH_CODE, OAUTH_STATE } from './callback.js';

const CONNECT_ACTIONS = new Set(['callback', 'config', 'start', 'status', 'disconnect', 'unlink', 'verify-unlink']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export default async function handler(req, res, dependencies = {}) {
    const query = req.query || {};
    // A browser returning to the old endpoint can arrive without its action parameter.
    const legacyReturn = query.action === undefined
        && ['state', 'code', 'error'].some(key => Object.hasOwn(query, key));
    if (req.method === 'GET' && (query.action === 'callback' || legacyReturn)) {
        return returnToLichess(req, res, dependencies);
    }

    const env = dependencies.env || process.env;
    const config = lichessConnectConfig(env);
    const action = String(query.action || 'status');
    if (!CONNECT_ACTIONS.has(action)) return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    if (!setCorsHeaders(req, res, ['GET', 'POST', 'DELETE'])) return;
    if (req.method === 'OPTIONS') return res.status(204).end();
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (action === 'config' && req.method === 'GET') return res.status(200).json(publicLichessCapabilities(env));
    if (!config.enabled) return res.status(404).json({ code: 'LICHESS_CONNECT_DISABLED' });
    if (['unlink', 'verify-unlink'].includes(action) && !config.unlinkEnabled) {
        return res.status(404).json({ code: 'LICHESS_UNLINK_DISABLED' });
    }
    if (!config.redirectUri || !lichessCryptoReady(env)) {
        return res.status(503).json({ code: 'LICHESS_CONNECT_NOT_CONFIGURED' });
    }
    const authenticate = dependencies.authenticate || authenticateRequest;
    const auth = await authenticate(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);
    const rate = (dependencies.rateLimit || checkRateLimit)(auth.userId, {
        windowMs: 60_000, max: ['unlink', 'verify-unlink'].includes(action) ? 5 : ['start', 'callback'].includes(action) ? 6 : 30,
        prefix: `caissa-lichess-${action}`
    });
    if (!rate.allowed) return res.status(429).json({ code: 'RATE_LIMITED' });
    try {
        const store = dependencies.store || createLichessStore();
        if (action === 'start' && req.method === 'POST') return await start(res, auth, store, config, env);
        if (action === 'callback' && req.method === 'POST') {
            return await callback(req, res, auth, store, config, env, dependencies.fetchImpl);
        }
        if (action === 'status' && req.method === 'GET') return await status(res, auth, store);
        if (action === 'disconnect' && req.method === 'DELETE') {
            return await disconnect(res, auth, store, config, env, dependencies.fetchImpl);
        }
        if (action === 'unlink' && req.method === 'POST') {
            return await unlink(req, res, auth, store, config, env, dependencies);
        }
        if (action === 'verify-unlink' && req.method === 'POST') {
            if (!await requireRecentIdentity(req, res, auth, env, dependencies)) return;
            return res.status(200).json({ backendReady: true, requiresReauthentication: false });
        }
        return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    } catch (error) { return mappedError(res, error); }
}

async function start(res, auth, store, config, env) {
    const material = createPkceMaterial();
    const encrypted = encryptLichessSecret(material.verifier, `oauth:${hashLichessState(material.state)}`, env);
    await store.createTransaction({
        state_hash: hashLichessState(material.state), clerk_user_id: auth.userId,
        verifier_ciphertext: encrypted.ciphertext, verifier_iv: encrypted.iv, verifier_tag: encrypted.tag,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString()
    });
    const url = new URL('https://lichess.org/oauth');
    url.search = new URLSearchParams({
        response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri,
        code_challenge_method: 'S256', code_challenge: material.challenge,
        scope: config.scopes.join(' '), state: material.state
    }).toString();
    return res.status(200).json({ authorizationUrl: url.toString() });
}

async function status(res, auth, store) {
    const connection = store.associationForUser
        ? await store.associationForUser(auth.userId)
        : await store.connectionForUser(auth.userId);
    if (!connection) return res.status(200).json({ connected: false, associated: false });
    return res.status(200).json({
        connected: connection.status === 'connected',
        associated: true,
        version: connection.version,
        unlinkPending: connection.status === 'unlinking',
        account: publicAccount(connection),
        profileUrl: `https://lichess.org/@/${encodeURIComponent(connection.lichess_username)}`
    });
}

async function callback(req, res, auth, store, config, env, fetchImpl) {
    const { state, code, error } = req.body || {};
    const result = status => res.status(200).json({ result: status });
    if (typeof state !== 'string' || !OAUTH_STATE.test(state)) return result('invalid_state');
    const oauthError = error === 'access_denied' || error === 'oauth_error';
    if (!oauthError && (typeof code !== 'string' || !OAUTH_CODE.test(code))) return result('invalid_code');
    const transaction = await store.consumeTransaction(hashLichessState(state), auth.userId);
    if (!transaction || auth.userId !== transaction.clerk_user_id) return result('invalid_state');
    if (oauthError) return result(error === 'access_denied' ? 'cancelled' : 'oauth_error');
    let issuedToken = null;
    try {
        const verifier = decryptLichessSecret({
            ciphertext: transaction.verifier_ciphertext, iv: transaction.verifier_iv, tag: transaction.verifier_tag
        }, `oauth:${hashLichessState(state)}`, env);
        const anonymous = createLichessClient({ userAgent: config.userAgent, fetchImpl });
        const tokenResponse = await anonymous.request('/api/token', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: formBody({ grant_type: 'authorization_code', code, code_verifier: verifier,
                redirect_uri: config.redirectUri, client_id: config.clientId })
        });
        const token = await readLichessJson(tokenResponse);
        if (!OAUTH_CODE.test(String(token.access_token || ''))) throw new Error('LICHESS_TOKEN_INVALID');
        issuedToken = token.access_token;
        const client = createLichessClient({ token: token.access_token, userAgent: config.userAgent, fetchImpl });
        const profile = await readLichessJson(await client.request('/api/account'));
        if (!profile?.id || !profile?.username) throw new Error('LICHESS_PROFILE_INVALID');
        const encrypted = encryptLichessSecret(token.access_token, `token:${transaction.clerk_user_id}:${String(profile.id).toLowerCase()}`, env);
        await store.upsertConnection({
            clerk_user_id: transaction.clerk_user_id,
            lichess_user_id: String(profile.id).toLowerCase(), lichess_username: String(profile.username),
            token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv, token_tag: encrypted.tag,
            token_scopes: config.scopes,
            token_expires_at: Number.isFinite(token.expires_in) ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null,
            profile: sanitizeProfile(profile), status: 'connected', disconnected_at: null,
            updated_at: new Date().toISOString()
        }, {
            expectedVersion: Number.isInteger(transaction.connection_version) ? transaction.connection_version : 0,
            oauthCreatedAt: transaction.created_at
        });
        return result('connected');
    } catch (error) {
        const code = safeCode(error);
        if (issuedToken && ['LICHESS_ACCOUNT_ALREADY_LINKED', 'LICHESS_DIFFERENT_ACCOUNT_RESERVED',
            'LICHESS_STALE_OAUTH_CALLBACK'].includes(code)) {
            await revokeIssuedToken(issuedToken, config, fetchImpl).catch(() => {});
        }
        console.warn('caissa_lichess_oauth_callback_failed', { code });
        if (code === 'LICHESS_ACCOUNT_ALREADY_LINKED') return result('account_already_linked');
        if (code === 'LICHESS_STALE_OAUTH_CALLBACK') return result('connection_expired');
        return result('connect_failed');
    }
}

async function revokeIssuedToken(token, config, fetchImpl) {
    const client = createLichessClient({ token, userAgent: config.userAgent, fetchImpl });
    const response = await client.request('/api/token', { method: 'DELETE', signal: AbortSignal.timeout(5_000) });
    if (!response.ok && response.status !== 401) throw new Error('LICHESS_REVOCATION_FAILED');
}

async function disconnect(res, auth, store, config, env, fetchImpl) {
    const connection = await store.connectionForUser(auth.userId);
    if (!connection) return res.status(204).end();
    const operation = config.unlinkEnabled ? crypto.randomUUID() : null;
    if (operation && !await store.reserveBoardMutation(auth.userId, connection.version, operation, 30_000)) {
        throw new Error('LICHESS_BOARD_OPERATION_PENDING');
    }
    const token = decryptLichessSecret({ ciphertext: connection.token_ciphertext, iv: connection.token_iv, tag: connection.token_tag },
        `token:${auth.userId}:${connection.lichess_user_id}`, env);
    const client = createLichessClient({ token, userAgent: config.userAgent, fetchImpl });
    const upstream = await client.request('/api/token', { method: 'DELETE', signal: AbortSignal.timeout(8_000) });
    if (!upstream.ok && upstream.status !== 401) {
        const error = new Error('LICHESS_REVOCATION_FAILED'); error.status = upstream.status; throw error;
    }
    await store.disconnect(auth.userId, connection.version);
    if (operation) await store.releaseBoardMutation(auth.userId, operation).catch(() => {});
    return res.status(204).end();
}

async function unlink(req, res, auth, store, config, env, dependencies) {
    if (!await requireRecentIdentity(req, res, auth, env, dependencies)) return;
    if (req.body?.confirmation !== 'UNLINK' || !Number.isSafeInteger(req.body?.version) || req.body.version < 1) {
        return res.status(422).json({ code: 'CONFIRMATION_REQUIRED' });
    }
    if (['userId', 'user_id', 'clerkId', 'clerk_id', 'subject', 'email']
        .some(key => Object.hasOwn(req.body || {}, key))) {
        return res.status(400).json({ code: 'OWNER_FIELD_FORBIDDEN' });
    }
    const idempotencyKey = String(req.headers?.['idempotency-key'] || '');
    if (!UUID.test(idempotencyKey)) return res.status(400).json({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    const operationId = crypto.randomUUID();
    const prepared = await store.beginUnlink({
        clerkUserId: auth.userId,
        operationId,
        expectedVersion: req.body.version,
        idempotencyHash: digest(idempotencyKey),
        reverificationHash: digest(`session:${auth.sessionId}`)
    });
    if (prepared?.status === 'ALREADY_UNLINKED') {
        return res.status(200).json({ status: 'ALREADY_UNLINKED' });
    }
    if (prepared?.status !== 'READY' || !UUID.test(String(prepared.operation_id || ''))) {
        throw Object.assign(new Error('LICHESS_UNLINK_PREPARE_FAILED'), { code: 'LICHESS_UNLINK_PREPARE_FAILED' });
    }

    const anonymous = createLichessClient({ userAgent: config.userAgent, fetchImpl: dependencies.fetchImpl });
    const token = decryptLichessSecret({
        ciphertext: prepared.token_ciphertext, iv: prepared.token_iv, tag: prepared.token_tag
    }, `token:${auth.userId}:${prepared.lichess_user_id}`, env);
    const client = createLichessClient({ token, userAgent: config.userAgent, fetchImpl: dependencies.fetchImpl });
    let activeGames;
    try {
        const nowPlaying = await client.request('/api/account/playing?nb=1', { signal: AbortSignal.timeout(8_000) });
        if (nowPlaying.status === 401) {
            const playing = await anonymous.request(`/api/games/user/${encodeURIComponent(prepared.lichess_user_id)}`
                + '?ongoing=true&finished=false&max=1&moves=false',
            { accept: 'application/x-ndjson', signal: AbortSignal.timeout(8_000) });
            if (playing.status !== 200 || !playing.headers.get('content-type')?.startsWith('application/x-ndjson')) {
                throw new Error('Invalid ongoing-game response');
            }
            activeGames = (await playing.text()).trim().length > 0;
        } else {
            const snapshot = await readLichessJson(nowPlaying);
            if (!Array.isArray(snapshot.nowPlaying)) throw new Error('Invalid ongoing-game snapshot');
            activeGames = snapshot.nowPlaying.length > 0;
        }
    } catch {
        throw new Error('LICHESS_ACTIVE_GAMES_CHECK_FAILED');
    }
    if (activeGames) {
        await store.cancelUnlink(auth.userId, prepared.operation_id);
        return res.status(409).json({ code: 'LICHESS_ACTIVE_GAMES_PREVENT_UNLINK' });
    }

    try {
        const upstream = await client.request('/api/token', { method: 'DELETE', signal: AbortSignal.timeout(8_000) });
        if (!upstream.ok && upstream.status !== 401) throw new Error('Lichess did not revoke the token');
        const probe = await client.request('/api/account', { signal: AbortSignal.timeout(8_000) });
        if (probe.status !== 401) throw new Error('Lichess did not confirm rejection of the token');
    } catch {
        throw new Error('LICHESS_REVOCATION_FAILED');
    }
    const completed = await store.completeUnlink(auth.userId, prepared.operation_id);
    if (!['UNLINKED', 'ALREADY_UNLINKED'].includes(completed?.status)) throw new Error('LICHESS_UNLINK_FINALIZE_FAILED');
    return res.status(200).json({ status: completed.status });
}

async function requireRecentIdentity(req, res, auth, env, dependencies) {
    if (!exactEffectOrigin(req, env)) {
        res.status(403).json({ code: 'REQUEST_ORIGIN_REJECTED' }); return false;
    }
    if (!String(req.headers?.['content-type'] || '').toLowerCase().startsWith('application/json')) {
        res.status(415).json({ code: 'JSON_REQUIRED' }); return false;
    }
    if (!freshReverification(auth) || !auth.tokenId) {
        res.status(403).json({ code: 'REVERIFICATION_REQUIRED', level: 'first_factor', maxAgeMinutes: 5 });
        return false;
    }
    const verifySession = dependencies.verifyActiveSession || createActiveClerkSessionVerifier({
        env, getClerkSession: dependencies.getClerkSession, createClerkClient: dependencies.createClerkClient,
        log: dependencies.log
    });
    const active = await verifySession(auth, { authority: auth.authority });
    if (!active?.authenticated) { respondAuthFailure(res, active); return false; }
    return true;
}

function exactEffectOrigin(req, env) {
    const origin = String(req.headers?.origin || '');
    const allowed = new Set(['https://www.caissa-chess.org', ...String(env.CAISSA_BROWSER_ORIGINS || '')
        .split(',').map(value => value.trim()).filter(Boolean)]);
    const fetchSite = String(req.headers?.['sec-fetch-site'] || 'same-origin');
    return allowed.has(origin) && ['same-origin', 'same-site'].includes(fetchSite);
}

function digest(value) {
    return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function sanitizeProfile(profile) {
    const perfs = {};
    for (const key of ['bullet', 'blitz', 'rapid', 'classical', 'correspondence']) {
        if (Number.isFinite(profile?.perfs?.[key]?.rating)) perfs[key] = { rating: profile.perfs[key].rating, prov: profile.perfs[key].prov === true };
    }
    return { id: String(profile.id), username: String(profile.username), title: profile.title || null, perfs };
}

function publicAccount(connection) {
    return { id: connection.lichess_user_id, username: connection.lichess_username,
        title: connection.profile?.title || null, perfs: connection.profile?.perfs || {} };
}

function mappedError(res, error) {
    const code = safeCode(error);
    const status = code === 'LICHESS_ACCOUNT_ALREADY_LINKED' ? 409
        : ['LICHESS_UNLINK_IN_PROGRESS', 'LICHESS_UNLINK_STATE_CONFLICT', 'LICHESS_BOARD_OPERATION_PENDING'].includes(code) ? 409
            : code === 'LICHESS_UNLINK_RATE_LIMITED' || code === 'LICHESS_RATE_LIMITED' ? 429
                : code === 'LICHESS_AUTH_EXPIRED' ? 401 : 503;
    if (error?.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
    console.warn('caissa_lichess_connect_failed', { code });
    return res.status(status).json({ code });
}

function safeCode(error) {
    return /^LICHESS_[A-Z0-9_]+$/u.test(String(error?.code || error?.message || ''))
        ? String(error.code || error.message) : 'LICHESS_CONNECT_FAILED';
}

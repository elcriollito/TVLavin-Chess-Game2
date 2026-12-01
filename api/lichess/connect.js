import { authenticateRequest, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/rate-limit.js';
import { createLichessClient, formBody, readLichessJson } from '../_lib/lichess-client.js';
import { lichessConnectConfig, publicLichessCapabilities } from '../_lib/lichess-connect-config.js';
import {
    createPkceMaterial, decryptLichessSecret, encryptLichessSecret, hashLichessState, lichessCryptoReady
} from '../_lib/lichess-crypto.js';
import { createLichessStore } from '../_lib/lichess-store.js';

const CONNECT_ACTIONS = new Set(['callback', 'config', 'start', 'status', 'disconnect']);
const OAUTH_STATE = /^[A-Za-z0-9_-]{40,128}$/u;
const OAUTH_CODE = /^[A-Za-z0-9_-]{8,512}$/u;

export default async function handler(req, res, dependencies = {}) {
    const env = dependencies.env || process.env;
    const config = lichessConnectConfig(env);
    const action = String(req.query?.action || 'status');
    if (!CONNECT_ACTIONS.has(action)) return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    if (action === 'callback' && req.method === 'GET') return returnToOnline(req, res, config);
    if (!setCorsHeaders(req, res, ['GET', 'POST', 'DELETE'])) return;
    if (req.method === 'OPTIONS') return res.status(204).end();
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (action === 'config' && req.method === 'GET') return res.status(200).json(publicLichessCapabilities(env));
    if (!config.enabled) return res.status(404).json({ code: 'LICHESS_CONNECT_DISABLED' });
    if (!config.redirectUri || !lichessCryptoReady(env)) {
        return res.status(503).json({ code: 'LICHESS_CONNECT_NOT_CONFIGURED' });
    }
    const authenticate = dependencies.authenticate || authenticateRequest;
    const auth = await authenticate(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);
    const rate = (dependencies.rateLimit || checkRateLimit)(auth.userId, {
        windowMs: 60_000, max: ['start', 'callback'].includes(action) ? 6 : 30, prefix: `caissa-lichess-${action}`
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
    const connection = await store.connectionForUser(auth.userId);
    if (!connection) return res.status(200).json({ connected: false });
    return res.status(200).json({
        connected: true,
        account: publicAccount(connection),
        profileUrl: `https://lichess.org/@/${encodeURIComponent(connection.lichess_username)}`
    });
}

function returnToOnline(req, res, config) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const state = String(req.query?.state || '');
    const code = String(req.query?.code || '');
    if (!config.enabled || !config.redirectUri || !OAUTH_STATE.test(state)) {
        return res.redirect(303, '/online?network=lichess&lichess=invalid_state');
    }
    const fragment = new URLSearchParams({ lichessReturn: '1', state });
    if (req.query?.error) fragment.set('error', req.query.error === 'access_denied' ? 'access_denied' : 'oauth_error');
    else if (OAUTH_CODE.test(code)) fragment.set('code', code);
    else return res.redirect(303, '/online?network=lichess&lichess=invalid_code');
    return res.redirect(303, `/online?network=lichess#${fragment}`);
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
        });
        return result('connected');
    } catch (error) {
        console.warn('caissa_lichess_oauth_callback_failed', { code: safeCode(error) });
        return result('connect_failed');
    }
}

async function disconnect(res, auth, store, config, env, fetchImpl) {
    const connection = await store.connectionForUser(auth.userId);
    if (!connection) return res.status(204).end();
    const token = decryptLichessSecret({ ciphertext: connection.token_ciphertext, iv: connection.token_iv, tag: connection.token_tag },
        `token:${auth.userId}:${connection.lichess_user_id}`, env);
    const client = createLichessClient({ token, userAgent: config.userAgent, fetchImpl });
    const upstream = await client.request('/api/token', { method: 'DELETE' });
    if (!upstream.ok && upstream.status !== 401) {
        const error = new Error('LICHESS_REVOCATION_FAILED'); error.status = upstream.status; throw error;
    }
    await store.disconnect(auth.userId);
    return res.status(204).end();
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
        : code === 'LICHESS_AUTH_EXPIRED' ? 401 : code === 'LICHESS_RATE_LIMITED' ? 429 : 503;
    if (error?.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
    console.warn('caissa_lichess_connect_failed', { code });
    return res.status(status).json({ code });
}

function safeCode(error) {
    return /^LICHESS_[A-Z0-9_]+$/u.test(String(error?.code || error?.message || ''))
        ? String(error.code || error.message) : 'LICHESS_CONNECT_FAILED';
}

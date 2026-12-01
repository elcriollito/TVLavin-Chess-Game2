import { authenticateRequest, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/rate-limit.js';
import { createLichessClient, formBody, readLichessJson } from '../_lib/lichess-client.js';
import { validateChallenge, validateSeek, validGameId, validMove } from '../_lib/lichess-board-policy.js';
import { lichessConnectConfig } from '../_lib/lichess-connect-config.js';
import { decryptLichessSecret } from '../_lib/lichess-crypto.js';
import { createLichessStore } from '../_lib/lichess-store.js';

const BOARD_ACTIONS = new Set(['events', 'game-stream', 'seek', 'ongoing', 'challenge', 'move', 'resign', 'abort', 'draw', 'history']);

export default async function handler(req, res, dependencies = {}) {
    const env = dependencies.env || process.env;
    const config = lichessConnectConfig(env);
    if (!setCorsHeaders(req, res, ['GET', 'POST'])) return;
    if (req.method === 'OPTIONS') return res.status(204).end();
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (!config.enabled) return res.status(404).json({ code: 'LICHESS_CONNECT_DISABLED' });
    const auth = await (dependencies.authenticate || authenticateRequest)(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);
    const action = String(req.query?.action || 'ongoing');
    if (!BOARD_ACTIONS.has(action)) return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    const streaming = ['events', 'game-stream', 'seek'].includes(action);
    const rate = (dependencies.rateLimit || checkRateLimit)(auth.userId, {
        windowMs: 60_000, max: streaming ? 20 : 90, prefix: `caissa-lichess-board-${action}`
    });
    if (!rate.allowed) return res.status(429).json({ code: 'RATE_LIMITED' });
    const store = dependencies.store || createLichessStore();
    try {
        const connection = await store.connectionForUser(auth.userId);
        if (!connection) return res.status(409).json({ code: 'LICHESS_NOT_CONNECTED' });
        const token = decryptLichessSecret({ ciphertext: connection.token_ciphertext,
            iv: connection.token_iv, tag: connection.token_tag }, `token:${auth.userId}:${connection.lichess_user_id}`, env);
        const client = createLichessClient({ token, userAgent: config.userAgent, fetchImpl: dependencies.fetchImpl });
        if (action === 'events' && req.method === 'GET') {
            const signal = responseSignal(req, res);
            return relay(req, res, await client.request('/api/stream/event', { accept: 'application/x-ndjson', signal }), config.streamMaxMs);
        }
        if (action === 'game-stream' && req.method === 'GET') {
            if (!validGameId(req.query?.gameId)) return res.status(400).json({ code: 'LICHESS_GAME_ID_INVALID' });
            const signal = responseSignal(req, res);
            return relay(req, res, await client.request(`/api/board/game/stream/${encodeURIComponent(req.query.gameId)}`,
                { accept: 'application/x-ndjson', signal }), config.streamMaxMs);
        }
        if (action === 'seek' && req.method === 'POST') {
            const checked = validateSeek(req.body);
            if (!checked.ok) return res.status(400).json({ code: checked.code });
            const signal = responseSignal(req, res);
            return relay(req, res, await client.request('/api/board/seek', { method: 'POST', accept: 'application/x-ndjson',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(checked.value), signal }), config.streamMaxMs);
        }
        if (action === 'ongoing' && req.method === 'GET') {
            return res.status(200).json(await readLichessJson(await client.request('/api/account/playing?nb=50')));
        }
        if (action === 'challenge' && req.method === 'POST') {
            const checked = validateChallenge(req.body);
            if (!checked.ok) return res.status(400).json({ code: checked.code });
            const { username, limit, increment, ...values } = checked.value;
            const body = limit === undefined ? values : { ...values, 'clock.limit': limit, 'clock.increment': increment };
            return res.status(200).json(await readLichessJson(await client.request(`/api/challenge/${encodeURIComponent(username)}`, {
                method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(body)
            })));
        }
        if (['move', 'resign', 'abort', 'draw'].includes(action) && req.method === 'POST') {
            return gameCommand(req, res, action, client);
        }
        if (action === 'history' && req.method === 'GET') return history(res, auth, connection, client, store);
        return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    } catch (error) { return mappedError(res, error); }
}

async function gameCommand(req, res, action, client) {
    const gameId = String(req.body?.gameId || '');
    if (!validGameId(gameId)) return res.status(400).json({ code: 'LICHESS_GAME_ID_INVALID' });
    let path;
    if (action === 'move') {
        const move = String(req.body?.move || '').toLowerCase();
        if (!validMove(move)) return res.status(400).json({ code: 'LICHESS_MOVE_INVALID' });
        path = `/api/board/game/${encodeURIComponent(gameId)}/move/${move}`;
    } else if (action === 'draw') {
        path = `/api/board/game/${encodeURIComponent(gameId)}/draw/${req.body?.accept === false ? 'no' : 'yes'}`;
    } else path = `/api/board/game/${encodeURIComponent(gameId)}/${action}`;
    return res.status(200).json(await readLichessJson(await client.request(path, { method: 'POST' })));
}

async function history(res, auth, connection, client, store) {
    const path = `/api/games/user/${encodeURIComponent(connection.lichess_username)}?max=50&pgnInJson=true&clocks=true&evals=false&opening=true`;
    const upstream = await client.request(path, { accept: 'application/x-ndjson' });
    if (!upstream.ok) await readLichessJson(upstream);
    const text = await upstream.text();
    const games = text.split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line)).map(game => normalizeHistory(auth.userId, connection, game));
    await store.saveGames(games);
    return res.status(200).json({ games: await store.gamesForUser(auth.userId, 50) });
}

function normalizeHistory(clerkUserId, connection, game) {
    const playerIsWhite = String(game.players?.white?.userId || '').toLowerCase() === connection.lichess_user_id;
    const opponent = playerIsWhite ? game.players?.black : game.players?.white;
    const winner = game.winner || null;
    const result = winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : game.status === 'aborted' ? '*' : '1/2-1/2';
    const complete = !['created', 'started'].includes(game.status);
    return {
        clerk_user_id: clerkUserId, provider: 'lichess', external_game_id: String(game.id),
        status: game.status === 'aborted' ? 'aborted' : complete ? 'completed' : 'active',
        opponent_name: opponent?.user?.name || opponent?.name || 'Lichess player', player_color: playerIsWhite ? 'white' : 'black',
        rated: game.rated === true, speed: game.speed || null, result: complete ? result : null,
        opening_name: game.opening?.name || null, pgn: game.pgn || null,
        source_url: `https://lichess.org/${game.id}`, started_at: game.createdAt ? new Date(game.createdAt).toISOString() : null,
        finished_at: complete && game.lastMoveAt ? new Date(game.lastMoveAt).toISOString() : null,
        updated_at: new Date().toISOString()
    };
}

async function relay(req, res, upstream, maxMs) {
    if (!upstream.ok || !upstream.body) {
        const body = await upstream.text().catch(() => '');
        const error = new Error(upstream.status === 401 ? 'LICHESS_AUTH_EXPIRED'
            : upstream.status === 429 ? 'LICHESS_RATE_LIMITED' : 'LICHESS_UPSTREAM_REJECTED');
        error.code = error.message; error.status = upstream.status;
        error.retryAfter = upstream.headers.get('retry-after'); error.upstreamBodyPresent = Boolean(body);
        throw error;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const reader = upstream.body.getReader();
    const deadline = Date.now() + maxMs;
    try {
        while (!res.writableEnded && Date.now() < deadline) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value?.length) res.write(Buffer.from(value));
        }
    } finally {
        await reader.cancel().catch(() => {});
        if (!res.writableEnded) res.end();
    }
}

function responseSignal(req, res) {
    const controller = new AbortController();
    req.once?.('aborted', () => controller.abort());
    res.once?.('close', () => controller.abort());
    return controller.signal;
}

function mappedError(res, error) {
    const raw = String(error?.code || error?.message || '');
    const code = /^LICHESS_[A-Z0-9_]+$/u.test(raw) ? raw : 'LICHESS_PROVIDER_UNAVAILABLE';
    const status = code === 'LICHESS_AUTH_EXPIRED' ? 401 : code === 'LICHESS_RATE_LIMITED' ? 429
        : code.endsWith('_INVALID') || code.endsWith('_UNSUPPORTED') ? 400 : 503;
    if (error?.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
    console.warn('caissa_lichess_board_failed', { code, upstreamStatus: Number(error?.status) || null });
    return res.status(status).json({ code });
}

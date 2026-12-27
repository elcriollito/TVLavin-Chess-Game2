import { randomUUID } from 'node:crypto';
import { authenticateRequest, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/rate-limit.js';
import { createLichessClient, formBody, readLichessJson } from '../_lib/lichess-client.js';
import { validateChallenge, validateSeek, validGameId, validMove } from '../_lib/lichess-board-policy.js';
import { lichessConnectConfig } from '../_lib/lichess-connect-config.js';
import { decryptLichessSecret } from '../_lib/lichess-crypto.js';
import { createLichessStore, lichessGrantExpired } from '../_lib/lichess-store.js';

const BOARD_ACTIONS = new Set(['events', 'game-stream', 'seek', 'ongoing', 'challenge', 'move', 'resign', 'abort', 'draw', 'history']);
const CHALLENGE_ACTIONS = new Set(['accept', 'decline', 'cancel']);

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
    let releaseMutation;
    try {
        const store = dependencies.store || createLichessStore();
        const connection = await store.connectionForUser(auth.userId);
        if (!connection) return res.status(409).json({ code: 'LICHESS_NOT_CONNECTED' });
        if (lichessGrantExpired(connection)) return res.status(401).json({ code: 'LICHESS_AUTH_EXPIRED' });
        const writes = config.unlinkEnabled && req.method === 'POST'
            && ['seek', 'challenge', 'move', 'resign', 'abort', 'draw'].includes(action);
        if (writes) {
            const operation = randomUUID();
            const reserved = await store.reserveBoardMutation(auth.userId, connection.version, operation, config.streamMaxMs + 20_000);
            if (!reserved) return res.status(409).json({ code: 'LICHESS_BOARD_OPERATION_PENDING' });
            releaseMutation = () => store.releaseBoardMutation(auth.userId, operation);
        }
        const token = decryptLichessSecret({ ciphertext: connection.token_ciphertext,
            iv: connection.token_iv, tag: connection.token_tag }, `token:${auth.userId}:${connection.lichess_user_id}`, env);
        const client = createLichessClient({
            token, userAgent: config.userAgent, fetchImpl: dependencies.fetchImpl,
            requestTimeoutMs: writes ? 15_000 : undefined
        });
        if (action === 'events' && req.method === 'GET') {
            return await relay(req, res, client, '/api/stream/event', {}, config.streamMaxMs);
        }
        if (action === 'game-stream' && req.method === 'GET') {
            if (!validGameId(req.query?.gameId)) return res.status(400).json({ code: 'LICHESS_GAME_ID_INVALID' });
            const path = `/api/board/game/stream/${encodeURIComponent(req.query.gameId)}`;
            return await relay(req, res, client, path, {}, config.streamMaxMs);
        }
        if (action === 'seek' && req.method === 'POST') {
            const checked = validateSeek(req.body);
            if (!checked.ok) return res.status(400).json({ code: checked.code });
            const request = {
                method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(checked.value)
            };
            if (checked.value.days !== undefined) {
                return res.status(200).json(await readLichessJson(await client.request('/api/board/seek', request)));
            }
            return await relay(req, res, client, '/api/board/seek', request, config.streamMaxMs);
        }
        if (action === 'ongoing' && req.method === 'GET') {
            return res.status(200).json(await readLichessJson(await client.request('/api/account/playing?nb=50')));
        }
        if (action === 'challenge' && req.method === 'POST') {
            const operation = req.body?.operation;
            if (operation !== undefined) {
                const id = req.body?.challengeId;
                if (!CHALLENGE_ACTIONS.has(operation) || !validGameId(id)) {
                    return res.status(400).json({ code: 'LICHESS_CHALLENGE_INVALID' });
                }
                const path = `/api/challenge/${encodeURIComponent(id)}/${operation}`;
                return res.status(200).json(await readLichessJson(await client.request(path, { method: 'POST' })));
            }
            const checked = validateChallenge(req.body);
            if (!checked.ok) return res.status(400).json({ code: checked.code });
            const { username, limit, increment, ...values } = checked.value;
            const body = limit === undefined ? values : { ...values, 'clock.limit': limit, 'clock.increment': increment };
            return res.status(200).json(await readLichessJson(await client.request(`/api/challenge/${encodeURIComponent(username)}`, {
                method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(body)
            })));
        }
        if (['move', 'resign', 'abort', 'draw'].includes(action) && req.method === 'POST') {
            return await gameCommand(req, res, action, client);
        }
        if (action === 'history' && req.method === 'GET') return await history(res, auth, connection, client, store);
        return res.status(405).json({ code: 'METHOD_NOT_ALLOWED' });
    } catch (error) {
        // On an uncertain upstream outcome, keep the reservation until the request deadline.
        releaseMutation = null;
        return mappedError(res, error);
    } finally {
        await releaseMutation?.().catch(() => {});
    }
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
    const exports = text.split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
        .filter(game => validGameId(game.id) && typeof game.status === 'string'
            && !['created', 'started', 'aborted', 'noStart'].includes(game.status));
    const games = exports.map(game => normalizeHistory(auth.userId, connection, game));
    const timeControls = new Map(exports.map(game => [game.id, {
        limit: game.clock?.initial, increment: game.clock?.increment, days: game.daysPerTurn
    }]));
    await store.saveGames(games);
    const saved = await store.gamesForUser(auth.userId, 50);
    return res.status(200).json({ games: saved.filter(game => game.status === 'completed').map(game => ({
        ...game, time_control: timeControls.get(game.external_game_id) || null
    })) });
}

function normalizeHistory(clerkUserId, connection, game) {
    const white = game.players?.white;
    const playerIsWhite = String(white?.user?.id || white?.userId || '').toLowerCase() === connection.lichess_user_id;
    const opponent = playerIsWhite ? game.players?.black : game.players?.white;
    const winner = game.winner || null;
    const result = winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2';
    return {
        clerk_user_id: clerkUserId, provider: 'lichess', external_game_id: String(game.id),
        status: 'completed',
        opponent_name: opponent?.user?.name || opponent?.name || 'Lichess player', player_color: playerIsWhite ? 'white' : 'black',
        rated: game.rated === true, speed: game.speed || null, result,
        opening_name: game.opening?.name || null, pgn: game.pgn || null,
        source_url: `https://lichess.org/${game.id}`, started_at: game.createdAt ? new Date(game.createdAt).toISOString() : null,
        finished_at: game.lastMoveAt ? new Date(game.lastMoveAt).toISOString() : null,
        updated_at: new Date().toISOString()
    };
}

async function relay(req, res, client, path, options, maxMs) {
    const signal = AbortSignal.any([responseSignal(req, res), AbortSignal.timeout(maxMs)]);
    const upstream = await client.request(path, { ...options, accept: 'application/x-ndjson', signal });
    if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel().catch(() => {});
        const error = new Error(upstream.status === 401 ? 'LICHESS_AUTH_EXPIRED'
            : upstream.status === 429 ? 'LICHESS_RATE_LIMITED' : 'LICHESS_UPSTREAM_REJECTED');
        error.code = error.message; error.status = upstream.status;
        error.retryAfter = upstream.headers.get('retry-after');
        throw error;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const reader = upstream.body.getReader();
    try {
        while (!res.writableEnded && !signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value?.length) res.write(Buffer.from(value));
        }
    } catch {
        // The response is already streaming. Closing it lets the client reconnect.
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

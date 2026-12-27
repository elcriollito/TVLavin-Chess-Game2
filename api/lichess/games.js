import { claimResource, rejectResource } from '../_lib/resource-admission.js';
import { checkRateLimit, getClientIP } from '../_lib/rate-limit.js';
import { fetchLichessGames, validateLichessGamesQuery } from '../_lib/lichess-games.js';

// Public completed games only. Never coalesce authenticated board traffic.
const inflight = new Map();
function subscribe(query, signal, fetchImpl) {
    const key = JSON.stringify([query.username, query.max, query.timeControl]);
    let entry = inflight.get(key);
    if (!entry) {
        if (inflight.size >= 8) return Promise.resolve({ status: 503, body: { success: false, error: 'SERVICE_BUSY' } });
        const controller = new AbortController();
        entry = { subscribers: 0, controller };
        inflight.set(key, entry);
        entry.work = fetchLichessGames(query, { signal: controller.signal, fetchImpl }).finally(() => {
            if (inflight.get(key) === entry) inflight.delete(key);
        });
    }
    entry.subscribers++;
    return new Promise((resolve, reject) => {
        const abort = () => resolve(null);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        entry.work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    }).finally(() => {
        if (--entry.subscribers === 0 && inflight.get(key) === entry) {
            inflight.delete(key);
            entry.controller.abort();
        }
    });
}

export default async function handler(req, res, dependencies = {}) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ success: false, error: 'Method not allowed' });
    }

    const query = validateLichessGamesQuery(req.query || {});
    if (!query.ok) return res.status(400).json({ success: false, error: query.error });
    const principal = getClientIP({ ...req, headers: req.headers || {} });
    const admission = (dependencies.rateLimit || checkRateLimit)(principal, { prefix: 'lichess-games', max: 30, windowMs: 60000 });
    if (!admission.allowed) return rejectResource(res, { status: 429, retry: admission.retryAfter || 60 });
    const client = new AbortController();
    const disconnect = () => client.abort();
    res.once?.('close', disconnect);
    let shared;
    try {
        shared = await claimResource('lichess', principal, 30, dependencies);
        if (client.signal.aborted) return;
        if (!shared.allowed) return rejectResource(res, shared);
        const result = await subscribe(query, client.signal, dependencies.fetchImpl);
        if (!client.signal.aborted) return res.status(result.status).json(result.body);
    } finally {
        res.off?.('close', disconnect);
        await shared?.release?.();
    }
}

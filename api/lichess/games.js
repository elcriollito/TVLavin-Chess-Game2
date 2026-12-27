import { fetchLichessGames } from '../_lib/lichess-games.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ success: false, error: 'Method not allowed' });
    }

    const client = new AbortController();
    const disconnect = () => client.abort();
    res.once?.('close', disconnect);
    try {
        const result = await fetchLichessGames(req.query || {}, { signal: client.signal });
        if (!client.signal.aborted) return res.status(result.status).json(result.body);
    } finally {
        res.off?.('close', disconnect);
    }
}

/**
 * Vercel Serverless Function: GET /api/library/pull
 *
 * Returns positions and collections modified after a given timestamp.
 * Query: ?since=ISO_TIMESTAMP (or 0 for full pull)
 * Returns: { positions, collections, serverTime, complete }
 */

import { verifyAuth, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { claimResource, rejectResource } from '../_lib/resource-admission.js';
import { getSupabase } from '../_lib/supabase.js';
import { logAction, logError } from '../_lib/logger.js';

export default async function handler(req, res, dependencies = {}) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (!setCorsHeaders(req, res, ['GET'])) return;

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const auth = await (dependencies.verifyAuth || verifyAuth)(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);

    const since = req.query?.since === '0' ? '1970-01-01T00:00:00Z' : req.query?.since || '1970-01-01T00:00:00Z';

    if (typeof since !== 'string' || since.length > 40 || !Number.isFinite(Date.parse(since))) {
        return res.status(400).json({ error: 'Invalid sync timestamp' });
    }

    const shared = await claimResource('library', auth.userId, 60, {
        env: dependencies.env, getDatabase: dependencies.getSupabase
    });
    if (!shared.allowed) return rejectResource(res, shared);
    try {
        const supabase = (dependencies.getSupabase || getSupabase)();

        // Resolve user UUID
        const { data: user, error: userErr } = await supabase
            .from('users')
            .select('id')
            .eq('clerk_id', auth.userId)
            .single();

        if (userErr || !user) {
            return res.status(404).json({ error: 'User not found' });
        }

        const userId = user.id;
        // Capture before either query. The inclusive legacy filter replays
        // intervening writes. This wall clock is not a DB commit sequence.
        const serverTime = new Date().toISOString();

        // Fetch positions modified after 'since'
        const { data: positions, count: positionCount, error: posErr } = await supabase
            .from('library_positions')
            .select('*', { count: 'exact' })
            .eq('user_id', userId)
            .gte('synced_at', since)
            .order('synced_at', { ascending: true })
            .limit(500);

        if (posErr) {
            logError('library_pull_positions', 'Library operation failed');
        }

        // Fetch collections modified after 'since'
        const { data: collections, count: collectionCount, error: colErr } = await supabase
            .from('library_collections')
            .select('*', { count: 'exact' })
            .eq('user_id', userId)
            .gte('synced_at', since)
            .order('synced_at', { ascending: true })
            .limit(200);

        if (colErr) {
            logError('library_pull_collections', 'Library operation failed');
        }

        if (posErr || colErr) return res.status(503).json({ error: 'Library data unavailable' });
        // An upstream page cap can also truncate below our own limits.
        if (!Array.isArray(positions) || !Array.isArray(collections) ||
            positions.length !== positionCount || collections.length !== collectionCount ||
            positions.length > 500 || collections.length > 200) {
            return res.status(409).json({ error: 'Library sync incomplete' });
        }
        logAction('library_pull', {
            detail: { positions: positions.length, collections: collections.length }
        });

        return res.status(200).json({
            positions, collections, serverTime, complete: true
        });

    } catch (err) {
        logError('library_pull', 'Library operation failed');
        return res.status(500).json({ error: 'Failed to fetch library data' });
    } finally {
        await shared.release();
    }
}

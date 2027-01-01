/**
 * Vercel Serverless Function: POST /api/library/delete
 *
 * Deletes positions or collections from the cloud for the authenticated user.
 * Body: { items: [{ local_id, type: 'position'|'collection' }] }
 * Returns: { deleted }
 */

import { verifyAuth, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { validLibraryDeletions } from '../_lib/library-guard.js';
import { claimResource, rejectResource } from '../_lib/resource-admission.js';
import { getSupabase } from '../_lib/supabase.js';
import { logAction, logError } from '../_lib/logger.js';

export default async function handler(req, res, dependencies = {}) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (!setCorsHeaders(req, res, ['POST'])) return;

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const auth = await (dependencies.verifyAuth || verifyAuth)(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);

    const { items } = req.body || {};
    if (!validLibraryDeletions(items) || !items.length) {
        return res.status(400).json({ error: 'Invalid library deletion list' });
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
        let deleted = 0;

        for (const item of items.slice(0, 200)) {
            const table = item.type === 'collection' ? 'library_collections' : 'library_positions';
            const { error } = await supabase
                .from(table)
                .delete()
                .eq('user_id', userId)
                .eq('local_id', item.local_id ?? item.localId);

            if (!error) deleted++;
        }

        if (deleted !== items.length) return res.status(503).json({ error: 'Library deletion incomplete' });
        logAction('library_delete', { detail: { deleted } });

        return res.status(200).json({ deleted });

    } catch (err) {
        logError('library_delete', 'Library operation failed');
        return res.status(500).json({ error: 'Failed to delete library items' });
    } finally {
        await shared.release();
    }
}

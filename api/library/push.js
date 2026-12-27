/**
 * Vercel Serverless Function: POST /api/library/push
 *
 * Upserts positions and collections from the client to the cloud.
 * Also processes deletions for items removed locally.
 * Body: { positions: [...], collections: [...], deletions: [...] }
 * Returns: { synced: { positions, collections, deletions }, serverTime }
 */

import { verifyAuth, respondAuthFailure, setCorsHeaders } from '../_lib/auth.js';
import { validLibraryDeletions } from '../_lib/library-guard.js';
import { claimResource, rejectResource } from '../_lib/resource-admission.js';
import { getSupabase } from '../_lib/supabase.js';
import { logAction, logError } from '../_lib/logger.js';

const MAX_ITEMS_PER_PUSH = 200;
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_ITEM_BYTES = 64 * 1024;

function jsonBytes(value) {
    try { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
    catch { return Number.POSITIVE_INFINITY; }
}

export function validateLibraryPushBody(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || jsonBytes(body) > MAX_BODY_BYTES) {
        return { ok: false, error: 'Library sync payload exceeds the 1 MiB limit' };
    }
    for (const key of ['positions', 'collections', 'deletions']) {
        const items = body[key];
        if (items !== undefined && !Array.isArray(items)) return { ok: false, error: `${key} must be an array` };
        if ((items?.length || 0) > MAX_ITEMS_PER_PUSH) return { ok: false, error: `${key} exceeds the 200 item limit` };
        if (items?.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
            return { ok: false, error: `${key} must contain objects` };
        }
        if (items?.some(item => jsonBytes(item) > MAX_ITEM_BYTES)) return { ok: false, error: `${key} contains an oversized item` };
    }
    return { ok: true };
}

export default async function handler(req, res, dependencies = {}) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (!setCorsHeaders(req, res, ['POST'])) return;

    if (req.method === 'OPTIONS') return res.status(200).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const auth = await (dependencies.verifyAuth || verifyAuth)(req);
    if (!auth.authenticated) return respondAuthFailure(res, auth);

    const bodyValidation = validateLibraryPushBody(req.body);
    if (!bodyValidation.ok) return res.status(413).json({ error: bodyValidation.error });
    const { positions, collections, deletions } = req.body;
    if (deletions !== undefined && !validLibraryDeletions(deletions)) {
        return res.status(400).json({ error: 'Invalid library deletion list' });
    }

    const shared = await claimResource('library', auth.userId, 60, {
        env: dependencies.env, getDatabase: dependencies.getSupabase
    });
    if (!shared.allowed) return rejectResource(res, shared);
    try {
        const supabase = (dependencies.getSupabase || getSupabase)();

        // Resolve user UUID from clerk_id
        const { data: user, error: userErr } = await supabase
            .from('users')
            .select('id')
            .eq('clerk_id', auth.userId)
            .single();

        if (userErr || !user) {
            logError('library_push', 'Library operation failed');
            return res.status(404).json({ error: 'User not found' });
        }

        const userId = user.id;
        let quotaExceeded = false;
        let syncedPositions = 0;
        let syncedCollections = 0;
        let syncedDeletions = 0;

        // Upsert positions
        if (Array.isArray(positions) && positions.length > 0) {
            const batch = positions.slice(0, MAX_ITEMS_PER_PUSH).map(p => ({
                user_id: userId,
                local_id: p.id || p.localId,
                fen: p.fen,
                fen_hash: p.fenHash || null,
                title: p.title || null,
                author: p.author || null,
                source: p.source || null,
                tags: p.tags || [],
                themes: p.themes || [],
                collection_local_id: p.collectionId || null,
                engine_report: p.engineReport || null,
                annotations: p.annotations || [],
                is_favorite: p.isFavorite || false,
                is_archived: p.isArchived || false,
                game_context: p.gameContext || null,
                local_created_at: p.dateAdded || p.localCreatedAt || null,
                local_updated_at: p.dateModified || p.localUpdatedAt || null,
                synced_at: new Date().toISOString()
            }));

            const { error } = await supabase
                .from('library_positions')
                .upsert(batch, { onConflict: 'user_id,local_id', ignoreDuplicates: false });

            if (error) {
                quotaExceeded ||= error.message === 'LIBRARY_QUOTA_EXCEEDED';
                logError('library_push_positions', 'Library operation failed');
            } else {
                syncedPositions = batch.length;
            }
        }

        // Upsert collections
        if (Array.isArray(collections) && collections.length > 0) {
            const batch = collections.slice(0, MAX_ITEMS_PER_PUSH).map(c => ({
                user_id: userId,
                local_id: c.id || c.localId,
                name: c.name,
                description: c.description || null,
                type: c.type || 'manual',
                game_metadata: c.gameMetadata || null,
                is_default: c.isDefault || false,
                local_created_at: c.dateCreated || c.localCreatedAt || null,
                local_updated_at: c.dateModified || c.localUpdatedAt || null,
                synced_at: new Date().toISOString()
            }));

            const { error } = await supabase
                .from('library_collections')
                .upsert(batch, { onConflict: 'user_id,local_id', ignoreDuplicates: false });

            if (error) {
                quotaExceeded ||= error.message === 'LIBRARY_QUOTA_EXCEEDED';
                logError('library_push_collections', 'Library operation failed');
            } else {
                syncedCollections = batch.length;
            }
        }

        // Process deletions
        if (Array.isArray(deletions) && deletions.length > 0) {
            for (const del of deletions.slice(0, MAX_ITEMS_PER_PUSH)) {
                const table = del.type === 'collection' ? 'library_collections' : 'library_positions';
                const { error } = await supabase
                    .from(table)
                    .delete()
                    .eq('user_id', userId)
                    .eq('local_id', del.localId ?? del.local_id);

                if (!error) syncedDeletions++;
            }
        }

        // Log sync action
        if (syncedPositions > 0 || syncedCollections > 0 || syncedDeletions > 0) {
            await supabase.from('library_sync_log').insert({
                user_id: userId,
                action: 'push',
                item_type: 'mixed',
                item_count: syncedPositions + syncedCollections + syncedDeletions
            });
        }

        // A failed or partial push must not advance the client's cursor.
        if (syncedPositions !== (positions?.length ?? 0) || syncedCollections !== (collections?.length ?? 0)
            || syncedDeletions !== (deletions?.length ?? 0)) {
            return res.status(quotaExceeded ? 409 : 503).json({
                error: quotaExceeded ? 'Library storage limit reached' : 'Library sync incomplete'
            });
        }
        logAction('library_push', {
            detail: { positions: syncedPositions, collections: syncedCollections, deletions: syncedDeletions }
        });

        return res.status(200).json({
            synced: { positions: syncedPositions, collections: syncedCollections, deletions: syncedDeletions },
            serverTime: new Date().toISOString()
        });

    } catch (err) {
        logError('library_push', 'Library operation failed');
        return res.status(500).json({ error: 'Failed to sync library data' });
    } finally {
        await shared.release();
    }
}

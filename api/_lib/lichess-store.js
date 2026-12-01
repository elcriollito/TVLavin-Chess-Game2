import { getSupabase } from './supabase.js';

export function createLichessStore({ db = getSupabase() } = {}) {
    return {
        async createTransaction(row) {
            const { error } = await db.from('caissa_lichess_oauth_transactions').insert(row);
            if (error) throw storeError(error, 'LICHESS_TRANSACTION_WRITE_FAILED');
        },
        async consumeTransaction(stateHash, clerkUserId, now = new Date()) {
            const consumedAt = now.toISOString();
            const { data, error } = await db.from('caissa_lichess_oauth_transactions')
                .update({ consumed_at: consumedAt })
                .eq('state_hash', stateHash).eq('clerk_user_id', clerkUserId)
                .is('consumed_at', null).gt('expires_at', consumedAt)
                .select('*').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_TRANSACTION_READ_FAILED');
            return data || null;
        },
        async upsertConnection(row) {
            const { error } = await db.from('caissa_lichess_connections').upsert(row, { onConflict: 'clerk_user_id' });
            if (error) throw storeError(error, error.code === '23505' ? 'LICHESS_ACCOUNT_ALREADY_LINKED' : 'LICHESS_CONNECTION_WRITE_FAILED');
        },
        async connectionForUser(clerkUserId) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .select('*').eq('clerk_user_id', clerkUserId).eq('status', 'connected').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_CONNECTION_READ_FAILED');
            return data || null;
        },
        async disconnect(clerkUserId, now = new Date()) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .update({ status: 'revoked', disconnected_at: now.toISOString(), updated_at: now.toISOString() })
                .eq('clerk_user_id', clerkUserId).eq('status', 'connected').select('*').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_DISCONNECT_FAILED');
            return data || null;
        },
        async saveGames(rows) {
            if (!rows.length) return;
            const { error } = await db.from('caissa_external_games').upsert(rows, {
                onConflict: 'clerk_user_id,provider,external_game_id'
            });
            if (error) throw storeError(error, 'LICHESS_HISTORY_WRITE_FAILED');
        },
        async gamesForUser(clerkUserId, limit = 50) {
            const { data, error } = await db.from('caissa_external_games').select('*')
                .eq('clerk_user_id', clerkUserId).eq('provider', 'lichess').eq('status', 'completed')
                .order('finished_at', { ascending: false, nullsFirst: false }).limit(limit);
            if (error) throw storeError(error, 'LICHESS_HISTORY_READ_FAILED');
            return data || [];
        }
    };
}

function storeError(error, fallback) {
    const wrapped = new Error(fallback);
    wrapped.code = fallback;
    wrapped.cause = error;
    return wrapped;
}

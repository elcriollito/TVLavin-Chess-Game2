import { getSupabase } from './supabase.js';

// Historical grants may have no expiration. Reject invalid timestamps rather than using a stale token.
export function lichessGrantExpired(connection, now = Date.now()) {
    return connection.token_expires_at != null && !(Date.parse(connection.token_expires_at) > now);
}

export function createLichessStore({ db = getSupabase() } = {}) {
    return {
        async createTransaction(row) {
            const { data: connection, error: readError } = await db.from('caissa_lichess_connections')
                .select('version, status').eq('clerk_user_id', row.clerk_user_id).maybeSingle();
            if (readError) throw storeError(readError, 'LICHESS_CONNECTION_READ_FAILED');
            if (connection?.status === 'unlinking') throw storeError(null, 'LICHESS_UNLINK_IN_PROGRESS');
            const { error } = await db.from('caissa_lichess_oauth_transactions').insert({
                ...row, connection_version: Number.isInteger(connection?.version) ? connection.version : 0
            });
            if (error) throw storeError(error, 'LICHESS_TRANSACTION_WRITE_FAILED');
        },
        async createUnlinkTransaction(row) {
            const { error } = await db.from('caissa_lichess_oauth_transactions').insert(row);
            if (error) throw storeError(error, 'LICHESS_TRANSACTION_WRITE_FAILED');
        },
        async policyUnlinkForUser(owner) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .select('status,version,lichess_user_id,token_ciphertext,token_iv,token_tag,unlink_operation_id,unlink_verifier,unlink_checks_at,unlink_started_at')
                .eq('clerk_user_id', owner).neq('status', 'unlinked').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_CONNECTION_READ_FAILED');
            return data;
        },
        async beginPolicyUnlink({ owner, account, version, operation, requestHash, sessionHash, grant }) {
            const { error } = await db.rpc('caissa_lichess_policy_begin', {
                p_owner: owner, p_account: account, p_version: version, p_operation: operation,
                p_request_hash: requestHash, p_session_hash: sessionHash, p_grant: grant
            });
            if (error) throw storeError(error, 'LICHESS_UNLINK_PREPARE_FAILED');
        },
        async claimPolicyRetry(owner, current, operation) {
            const cutoff = new Date(Date.now() - 120_000).toISOString();
            const { data, error } = await db.from('caissa_lichess_connections')
                .update({ unlink_operation_id: operation, unlink_started_at: new Date().toISOString() })
                .eq('clerk_user_id', owner).eq('version', current.version).eq('status', 'unlinking')
                .eq('unlink_operation_id', current.unlink_operation_id).lte('unlink_started_at', cutoff)
                .select('unlink_operation_id').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_UNLINK_PREPARE_FAILED');
            if (!data) throw storeError(null, 'LICHESS_UNLINK_IN_PROGRESS');
        },
        async recordPolicyUnlink(owner, operation, values) {
            const { data, error } = await db.from('caissa_lichess_connections').update(values)
                .eq('clerk_user_id', owner).eq('status', 'unlinking').eq('unlink_operation_id', operation)
                .select('unlink_operation_id').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_UNLINK_CHECKPOINT_FAILED');
            if (!data) throw storeError(null, 'LICHESS_UNLINK_STATE_CONFLICT');
        },
        async finishPolicyUnlink(owner, operation, release) {
            const { data, error } = await db.rpc('caissa_lichess_policy_finish', {
                p_owner: owner, p_operation: operation, p_release: release
            });
            if (error) throw storeError(error, 'LICHESS_UNLINK_FINALIZE_FAILED');
            return data;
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
        async upsertConnection(row, { expectedVersion = 0, oauthCreatedAt } = {}) {
            const { error } = await db.rpc('caissa_lichess_link_connection', {
                p_clerk_user_id: row.clerk_user_id,
                p_lichess_user_id: row.lichess_user_id,
                p_lichess_username: row.lichess_username,
                p_token_ciphertext: row.token_ciphertext,
                p_token_iv: row.token_iv,
                p_token_tag: row.token_tag,
                p_token_scopes: row.token_scopes,
                p_token_expires_at: row.token_expires_at,
                p_profile: row.profile,
                p_expected_version: expectedVersion,
                p_oauth_created_at: oauthCreatedAt
            });
            if (error) throw storeError(error, 'LICHESS_CONNECTION_WRITE_FAILED');
        },
        async connectionForUser(clerkUserId) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .select('*').eq('clerk_user_id', clerkUserId).eq('status', 'connected').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_CONNECTION_READ_FAILED');
            return data || null;
        },
        async associationForUser(clerkUserId) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .select('status,version,lichess_user_id,lichess_username,profile,token_expires_at')
                .eq('clerk_user_id', clerkUserId).neq('status', 'unlinked').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_CONNECTION_READ_FAILED');
            return data || null;
        },
        async reserveBoardMutation(clerkUserId, version, operationId, durationMs) {
            const now = new Date();
            const { data, error } = await db.from('caissa_lichess_connections')
                .update({ board_mutation_id: operationId, board_mutation_until: new Date(+now + durationMs).toISOString() })
                .eq('clerk_user_id', clerkUserId).eq('version', version).eq('status', 'connected')
                .or(`board_mutation_until.is.null,board_mutation_until.lte.${now.toISOString()}`)
                .select('board_mutation_id').maybeSingle();
            if (error) throw storeError(error, 'LICHESS_BOARD_OPERATION_FAILED');
            return Boolean(data);
        },
        async releaseBoardMutation(clerkUserId, operationId) {
            const { error } = await db.from('caissa_lichess_connections')
                .update({ board_mutation_id: null, board_mutation_until: null })
                .eq('clerk_user_id', clerkUserId).eq('board_mutation_id', operationId);
            if (error) throw storeError(error, 'LICHESS_BOARD_OPERATION_FAILED');
        },
        async disconnect(clerkUserId, version, now = new Date()) {
            const { data, error } = await db.from('caissa_lichess_connections')
                .update({ status: 'revoked', version: version + 1, disconnected_at: now.toISOString(), updated_at: now.toISOString() })
                .eq('clerk_user_id', clerkUserId).eq('version', version).eq('status', 'connected').select('*').maybeSingle();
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
    const upstream = String(error?.message || error?.details || '');
    const matched = /LICHESS_[A-Z0-9_]+/u.exec(upstream)?.[0];
    const code = matched || (error?.code === '23505' ? 'LICHESS_ACCOUNT_ALREADY_LINKED' : fallback);
    const wrapped = new Error(code);
    wrapped.code = code;
    wrapped.cause = error;
    return wrapped;
}

import { getSupabase } from './supabase.js';
import { PLAY_BETA } from './play-beta-policy.js';

const clean = result => {
    if (result?.error) throw new Error(`PLAY_BETA_STORE_${result.error.code || 'ERROR'}`);
    return Array.isArray(result?.data) ? result.data[0] : result?.data;
};
const bounded = promise => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PLAY_BETA_STORE_TIMEOUT')), PLAY_BETA.storeTimeoutMs);
    Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
});

export async function playBetaResult(promise) {
    return clean(await bounded(promise));
}

export function createPlayBetaStore(client = getSupabase()) {
    return Object.freeze({
        program: async () => playBetaResult(client.rpc('get_play_beta_program')),
        redeem: async input => playBetaResult(client.rpc('redeem_play_beta_invite', input)),
        session: async input => playBetaResult(client.rpc('touch_play_beta_session', input)),
        revokeSession: async hash => playBetaResult(client.rpc('revoke_play_beta_session', { p_session_hash: hash })),
        feedback: async input => playBetaResult(client.rpc('submit_play_beta_feedback', input)),
    });
}

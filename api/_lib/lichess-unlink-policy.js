import { createLichessClient, readLichessJson } from './lichess-client.js';

export const UNLINK_VERIFICATION_SCOPE = 'challenge:read';

// A completed checkpoint is meaningful only for the exact reserved account,
// verification grant, and operation that produced it.
export function createLichessUnlinkPolicy({ userAgent, fetchImpl }) {
    const options = { userAgent, fetchImpl, requestTimeoutMs: 5_000 };
    const anonymous = createLichessClient(options);
    const authorized = token => createLichessClient({ ...options, token });

    async function inspectToken(token) {
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{8,512}$/u.test(token)) {
            throw new Error('LICHESS_TOKEN_INVALID');
        }
        const map = await readLichessJson(await anonymous.request('/api/token/test', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: token
        }));
        if (!map || !Object.hasOwn(map, token)) throw new Error('LICHESS_TOKEN_PROBE_INVALID');
        const grant = map[token];
        if (grant === null) return null;
        if (typeof grant?.userId !== 'string' || typeof grant?.scopes !== 'string') {
            throw new Error('LICHESS_TOKEN_PROBE_INVALID');
        }
        return grant;
    }

    async function verifyActivity(token, reservedAccountId) {
        const grant = await inspectToken(token);
        if (grant === null || (grant.expires != null && (!Number.isSafeInteger(grant.expires) || grant.expires <= Date.now()))) {
            throw new Error('LICHESS_UNLINK_VERIFICATION_EXPIRED');
        }
        if (grant.userId !== reservedAccountId || grant.scopes !== UNLINK_VERIFICATION_SCOPE) {
            throw new Error('LICHESS_UNLINK_VERIFICATION_MISMATCH');
        }
        const client = authorized(token);
        const challenges = await readLichessJson(await client.request('/api/challenge'));
        if (!Array.isArray(challenges?.in) || !Array.isArray(challenges?.out)) {
            throw new Error('LICHESS_CHALLENGE_CHECK_FAILED');
        }
        if (challenges.in.length || challenges.out.length) throw new Error('LICHESS_PENDING_CHALLENGES_PREVENT_UNLINK');
        const games = await readLichessJson(await client.request('/api/account/playing?nb=1'));
        if (!Array.isArray(games?.nowPlaying)) throw new Error('LICHESS_ACTIVE_GAMES_CHECK_FAILED');
        if (games.nowPlaying.length) throw new Error('LICHESS_ACTIVE_GAMES_PREVENT_UNLINK');
    }

    async function revokeAndConfirm(token, reservedAccountId, requiredScope = UNLINK_VERIFICATION_SCOPE) {
        const grant = await inspectToken(token);
        if (grant === null) return;
        if (grant.userId !== reservedAccountId || grant.scopes !== requiredScope) {
            throw new Error('LICHESS_UNLINK_VERIFICATION_MISMATCH');
        }
        const response = await authorized(token).request('/api/token', { method: 'DELETE' });
        if (response.status !== 204 && response.status !== 401) throw new Error('LICHESS_REVOCATION_FAILED');
        if (await inspectToken(token) !== null) throw new Error('LICHESS_REVOCATION_FAILED');
    }

    return { inspectToken, verifyActivity, revokeAndConfirm };
}

// The caller must acquire the exclusive versioned operation before invoking
// this sequence. The checkpoint writer and finalizer must fence that operation.
export async function processLichessUnlink({
    policy, accountId, boardToken, verificationToken, checksRecorded,
    recordBoardRevocationIntent, recordChecks, finalize
}) {
    if (!checksRecorded) {
        await policy.verifyActivity(verificationToken, accountId);
        await recordBoardRevocationIntent();
        await policy.revokeAndConfirm(boardToken, accountId, 'board:play');
        // The read-only grant remains usable across Board token revocation.
        await policy.verifyActivity(verificationToken, accountId);
        await recordChecks();
    }
    await policy.revokeAndConfirm(verificationToken, accountId);
    return finalize();
}

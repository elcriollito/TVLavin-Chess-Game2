import assert from 'node:assert/strict';
import test from 'node:test';
import { createLichessUnlinkPolicy, processLichessUnlink } from '../../api/_lib/lichess-unlink-policy.js';

const boardToken = 'fixture-board-token';
const verificationToken = 'fixture-verification-token';
const accountId = 'fixture-account';

function fixture({ games = [[], []], challenges = { in: [], out: [] }, scope = 'challenge:read',
    verifiedId = accountId, boardScope = 'board:play', failFinalize = false, interrupt = null } = {}) {
    const tokens = new Map([
        [boardToken, { userId: accountId, scopes: boardScope }],
        [verificationToken, { userId: verifiedId, scopes: scope }]
    ]);
    const effects = [];
    const policy = createLichessUnlinkPolicy({
        userAgent: 'CAISSA test',
        fetchImpl: async (url, request) => {
            const path = new URL(url).pathname;
            const token = request.headers.get('Authorization')?.slice(7);
            if (path === '/api/token/test') return Response.json({ [request.body]: tokens.get(request.body) ?? null });
            if (!tokens.has(token)) return new Response(null, { status: 401 });
            if (path === '/api/challenge') return Response.json(challenges);
            if (path === '/api/account/playing') return Response.json({ nowPlaying: games.shift() });
            if (path === '/api/token') {
                if (interrupt === 'before' && token === boardToken) {
                    interrupt = null;
                    throw new Error('Interrupted before provider mutation');
                }
                effects.push(token === boardToken ? 'revoke board' : 'revoke verification');
                tokens.delete(token);
                if (interrupt === 'after' && token === boardToken) {
                    interrupt = null;
                    throw new Error('Provider reply lost');
                }
                return new Response(null, { status: 204 });
            }
            assert.fail(`Unexpected request to ${path}`);
        }
    });
    let checksRecorded = false;
    let fail = failFinalize;
    function run() {
        return processLichessUnlink({
            policy, accountId, boardToken, verificationToken, checksRecorded,
            recordBoardRevocationIntent: async () => { effects.push('record intent'); },
            recordChecks: async () => { checksRecorded = true; effects.push('record checks'); },
            finalize: async () => {
                if (fail) { fail = false; throw new Error('Database unavailable'); }
                effects.push('finalize');
                return { status: 'UNLINKED' };
            }
        });
    }
    return { run, tokens, effects };
}

for (const interrupt of ['before', 'after']) {
    test('policy rechecks activity after a lost request ' + interrupt + ' simulated Board deletion', async () => {
        const { run, effects, tokens } = fixture({ interrupt, games: [[], [{ gameId: 'arrived' }]] });
        await assert.rejects(run());
        assert.equal(tokens.has(boardToken), interrupt === 'before');
        assert.ok(tokens.has(verificationToken));
        const held = interrupt === 'before' ? ['record intent'] : ['record intent', 'revoke board'];
        assert.deepEqual(effects, held);
        await assert.rejects(run(), /LICHESS_.*GAME/);
        assert.deepEqual(effects, held);
    });
}

test('a new scoped grant can verify an already revoked Board connection', async () => {
    const { run, tokens, effects } = fixture();
    tokens.delete(boardToken);
    assert.deepEqual(await run(), { status: 'UNLINKED' });
    assert.deepEqual(effects, ['record intent', 'record checks', 'revoke verification', 'finalize']);
});

test('reject a substituted or over-scoped Board grant before token deletion', async () => {
    for (const boardScope of ['challenge:read', 'board:play,challenge:read']) {
        const { run, effects } = fixture({ boardScope });
        await assert.rejects(run(), { message: 'LICHESS_UNLINK_VERIFICATION_MISMATCH' });
        assert.deepEqual(effects, ['record intent']);
    }
});

test('a correspondence match arriving during revocation blocks release', async () => {
    const { run, effects } = fixture({ games: [[], [{ gameId: 'abcdefgh' }]] });
    await assert.rejects(run(), { message: 'LICHESS_ACTIVE_GAMES_PREVENT_UNLINK' });
    assert.deepEqual(effects, ['record intent', 'revoke board']);
});

test('known active games and incoming or outgoing challenges block Board revocation', async () => {
    const scenarios = [
        [{ games: [[{ gameId: 'abcdefgh' }]] }, 'LICHESS_ACTIVE_GAMES_PREVENT_UNLINK'],
        [{ challenges: { in: [{}], out: [] } }, 'LICHESS_PENDING_CHALLENGES_PREVENT_UNLINK'],
        [{ challenges: { in: [], out: [{}] } }, 'LICHESS_PENDING_CHALLENGES_PREVENT_UNLINK'],
        [{ challenges: { out: [] } }, 'LICHESS_CHALLENGE_CHECK_FAILED']
    ];
    for (const [options, message] of scenarios) {
        const { run, effects } = fixture(options);
        await assert.rejects(run(), { message });
        assert.deepEqual(effects, []);
    }
});

test('a different Lichess identity or excess authorization cannot release the association', async () => {
    for (const options of [{ verifiedId: 'another-account' }, { scope: 'challenge:read,board:play' }]) {
        const { run, effects } = fixture(options);
        await assert.rejects(run(), { message: 'LICHESS_UNLINK_VERIFICATION_MISMATCH' });
        assert.deepEqual(effects, []);
    }
});

test('retry verifies revoked credentials and finalizes from a previously persisted checkpoint', async () => {
    const { run, effects, tokens } = fixture({ failFinalize: true });
    await assert.rejects(run(), /Database unavailable/u);
    assert.equal(tokens.size, 0);
    assert.deepEqual(await run(), { status: 'UNLINKED' });
    assert.deepEqual(effects, ['record intent', 'revoke board', 'record checks', 'revoke verification', 'finalize']);
});

test('a retry rechecks activity after Board revocation when no checkpoint was saved', async () => {
    const { run, effects, tokens } = fixture({
        games: [[], undefined, [], []]
    });
    await assert.rejects(run(), { message: 'LICHESS_ACTIVE_GAMES_CHECK_FAILED' });
    assert.equal(tokens.has(boardToken), false);
    assert.equal(tokens.has(verificationToken), true);
    assert.deepEqual(effects, ['record intent', 'revoke board']);
    assert.deepEqual(await run(), { status: 'UNLINKED' });
    assert.deepEqual(effects, ['record intent', 'revoke board', 'record intent', 'record checks', 'revoke verification', 'finalize']);
});

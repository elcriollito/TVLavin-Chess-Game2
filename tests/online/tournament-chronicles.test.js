import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    assembleFinalTournamentResult,
    validateFinalTournamentResult
} from '../../api/_lib/online-tournament-chronicles.js';
import {
    projectPersonalTournamentResult,
    projectPublicTournamentResult
} from '../../api/_lib/online-tournament-chronicles-projection.js';

const CAPTURED_AT = '2026-11-25T15:00:00Z';
const fixture = name => JSON.parse(readFileSync(
    new URL(`../fixtures/tournament-chronicles/${name}.json`, import.meta.url), 'utf8'
));
const assemble = input => assembleFinalTournamentResult(input, { capturedAt: CAPTURED_AT });
const codes = assembled => assembled.diagnostics.map(row => row.code);

test('assembles an Arena snapshot from persisted ranks and scored game links', () => {
    const assembled = assemble(fixture('arena-completed'));
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.deepEqual(assembled.result.standings[0].rows.map(row => row.participantId),
        ['user-a', 'user-b', 'user-c']);
    assert.deepEqual(assembled.result.standings[0].rows.map(row => row.pointsHalfUnits), [8, 2, 2]);
    assert.deepEqual(assembled.result.games.map(row => row.gameId),
        ['arena-game-1', 'arena-game-2', 'arena-game-3']);
    assert.equal(Object.hasOwn(assembled.result.games[0], 'publicGameRef'), false);
    assert.equal(assembled.result.games[1].whitePointsHalfUnits, 4);
    assert.equal(assembled.result.podium, null);
    assert.equal(assembled.result.podiumPolicy.status, 'pending-owner-approval');
    assert.match(assembled.result.inputDigest, /^[a-f0-9]{64}$/u);
});

test('assembles Daily exact units and preserves its persisted final ordering', () => {
    const assembled = assemble(fixture('daily-completed'));
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.deepEqual(assembled.result.standings[0].rows.map(row => [
        row.participantId, row.pointsHalfUnits, row.sonnebornBergerQuarterUnits, row.rank
    ]), [
        ['user-a', 5, 18, 1],
        ['user-b', 4, 14, 2],
        ['user-c', 3, 14, 3]
    ]);
    assert.deepEqual(assembled.result.podiumPolicy.questions,
        ['played-game eligibility', 'multiple terminal Daily groups']);
});

function twoRoundDailyFixture() {
    const source = fixture('daily-completed');
    source.participants.push({ userId: 'user-d' });
    source.groups = [];
    source.games = [];
    const group = (id, roundNumber, groupNumber, players, seeds) => {
        const completedAt = roundNumber === 1 ? '2026-11-10T16:00:00Z' : source.tournament.completedAt;
        source.groups.push({
            id, roundNumber, groupNumber, qualifierCount: 1, completedAt, state: 'completed',
            members: players.map((userId, index) => ({
                userId, seed: seeds[index], rank: index + 1, qualified: index === 0,
                score: 1, tieBreak: 1, gamesPlayed: 2, wins: 0, draws: 2, losses: 0
            }))
        });
        for (let leg = 0; leg < 2; leg += 1) {
            source.games.push({
                id: `${id}-${leg + 1}`, groupId: id, roundNumber,
                whiteUserId: players[leg], blackUserId: players[1 - leg],
                status: 'completed', result: '1/2-1/2', termination: 'agreement',
                completedAt, scoredAt: completedAt, whitePoints: 1, blackPoints: 1
            });
        }
    };
    group('daily-group-a', 1, 1, ['user-a', 'user-d'], [1, 4]);
    group('daily-group-b', 1, 2, ['user-b', 'user-c'], [2, 3]);
    group('daily-group-final', 2, 1, ['user-a', 'user-b'], [1, 2]);
    return source;
}

test('Daily preserves prior rounds and checks progression between persisted groups', () => {
    const source = twoRoundDailyFixture();
    const assembled = assemble(source);
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.deepEqual(assembled.result.standings.map(group => group.roundNumber), [1, 1, 2]);
    assert.equal(assembled.result.playedCount, 4);
    assert.equal(assembled.result.podium, null);
    assert.ok(assembled.result.podiumPolicy.questions.includes('multiple terminal Daily groups'));

    const wrongAdvance = twoRoundDailyFixture();
    wrongAdvance.groups[2].members[1].userId = 'user-c';
    wrongAdvance.games[4].blackUserId = 'user-c';
    wrongAdvance.games[5].whiteUserId = 'user-c';
    assert.ok(codes(assemble(wrongAdvance)).includes('DAILY_ROUND_ADVANCEMENT_MISMATCH'));
});

test('Daily holds certification when terminal groups still require another round', () => {
    const source = twoRoundDailyFixture();
    source.groups.pop();
    source.games.splice(-2);
    const assembled = assemble(source);
    assert.equal(assembled.result, null);
    assert.ok(codes(assembled).includes('DAILY_NEXT_ROUND_REQUIRED'));
});

test('Daily requires both color assignments even if the duplicated leg has a different game ID', () => {
    const source = twoRoundDailyFixture();
    source.games[1].whiteUserId = source.games[0].whiteUserId;
    source.games[1].blackUserId = source.games[0].blackUserId;
    assert.ok(codes(assemble(source)).includes('DAILY_PAIRINGS_INCOMPLETE'));
});

test('canonicalization makes input order and identical retries digest-stable', () => {
    const source = fixture('daily-completed');
    const first = assemble(source);
    const reordered = structuredClone(source);
    reordered.groups[0].members.reverse();
    reordered.games.reverse();
    reordered.games.push(structuredClone(reordered.games[0]));
    reordered.games[0].publicGameRef = 'permission-dependent-reference';
    const second = assembleFinalTournamentResult(reordered, { capturedAt: '2026-11-25T16:00:00Z' });
    assert.equal(second.ok, true, JSON.stringify(second.diagnostics));
    assert.equal(second.result.inputDigest, first.result.inputDigest);
});

test('contradictory duplicate game evidence retains certification', () => {
    const source = fixture('daily-completed');
    source.games.push({ ...source.games[0], result: '0-1', whitePoints: 0, blackPoints: 2 });
    const assembled = assemble(source);
    assert.equal(assembled.ok, false);
    assert.equal(assembled.result, null);
    assert.ok(codes(assembled).includes('CONTRADICTORY_GAME_DUPLICATE'));
});

test('Daily verifies persisted Sonneborn-Berger against distinct scored game links', () => {
    const source = fixture('daily-completed');
    source.groups[0].members[0].tieBreak += 0.25;
    assert.ok(codes(assemble(source)).includes('DAILY_TIE_BREAK_MISMATCH'));
});

test('partial, cancelled, empty, and inconsistent captures are rejected', () => {
    const active = fixture('arena-completed');
    active.tournament.status = 'finishing';
    assert.ok(codes(assemble(active)).includes('TOURNAMENT_NOT_COMPLETED'));

    const cancelled = fixture('arena-completed');
    cancelled.tournament.status = 'cancelled';
    assert.ok(codes(assemble(cancelled)).includes('TOURNAMENT_NOT_COMPLETED'));

    const empty = fixture('arena-completed');
    empty.participants = [];
    empty.games = [];
    assert.ok(codes(assemble(empty)).includes('EMPTY_STANDINGS'));

    const unscored = fixture('arena-completed');
    unscored.games[0].scoredAt = null;
    assert.ok(codes(assemble(unscored)).includes('COMPLETED_GAME_NOT_SCORED'));

    const wrongGroup = fixture('daily-completed');
    wrongGroup.games[0].groupId = 'not-a-persisted-group';
    assert.ok(codes(assemble(wrongGroup)).includes('GAME_SCOPE_MISMATCH'));

    const wrongRound = fixture('daily-completed');
    wrongRound.games[0].roundNumber = 2;
    assert.ok(codes(assemble(wrongRound)).includes('GAME_SCOPE_MISMATCH'));
});

test('Arena deadline aborts are audit-preserved and never scored', () => {
    const source = fixture('arena-completed');
    source.tournament.finishingPolicy = 'abort_at_deadline';
    source.tournament.endsAt = source.tournament.completedAt;
    source.games.push({
        id: 'arena-deadline-abort', whiteUserId: 'user-a', blackUserId: 'user-b',
        status: 'aborted', result: null, termination: 'tournament_deadline',
        completedAt: source.tournament.completedAt, scoredAt: null,
        whitePoints: null, blackPoints: null, publicGameRef: null
    });
    const assembled = assemble(source);
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.equal(assembled.result.games.find(row => row.gameId === 'arena-deadline-abort').counted, false);

    source.games[0].completedAt = source.tournament.endsAt;
    assert.ok(codes(assemble(source)).includes('GAME_AT_OR_AFTER_DEADLINE'));
});

test('Arena strict admits a persisted game one microsecond before the deadline', () => {
    const source = fixture('arena-completed');
    source.tournament.finishingPolicy = 'abort_at_deadline';
    source.tournament.endsAt = '2026-11-20T18:55:00.100500Z';
    source.games[0].completedAt = '2026-11-20T13:55:00.100499-05:00';
    source.games[0].scoredAt = '2026-11-20T18:55:00.101Z';
    const assembled = assemble(source);
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.equal(assembled.result.games.find(game => game.gameId === source.games[0].id).completedAt,
        '2026-11-20T18:55:00.100499Z');
    assert.equal(assembled.result.rules.endsAt, '2026-11-20T18:55:00.100500Z');
    source.games[0].completedAt = '2026-11-20T18:55:00.100498Z';
    assert.notEqual(assemble(source).result.inputDigest, assembled.result.inputDigest);
    source.games[0].completedAt = '2026-11-20T18:55:00.100499Z';
    assert.equal(assemble(source).result.inputDigest, assembled.result.inputDigest);
    source.games[0].completedAt = '2026-11-20T18:55:00.100500Z';
    assert.ok(codes(assemble(source)).includes('GAME_AT_OR_AFTER_DEADLINE'));
});

test('official classification conflicts and unverified series block certification', () => {
    const conflict = fixture('daily-completed');
    conflict.identity.source = 'community';
    assert.ok(codes(assemble(conflict)).includes('IDENTITY_SOURCE_CONFLICT'));

    const unverified = fixture('daily-completed');
    unverified.identity.seriesId = null;
    assert.ok(codes(assemble(unverified)).includes('OFFICIAL_SERIES_UNVERIFIED'));
});

test('the validator detects later mutation of certified evidence', () => {
    const result = structuredClone(assemble(fixture('arena-completed')).result);
    result.name = 'Mutated after capture';
    assert.ok(validateFinalTournamentResult(result).some(row => row.code === 'INPUT_DIGEST_MISMATCH'));
    result.podium = [];
    assert.ok(validateFinalTournamentResult(result).some(row => row.code === 'PODIUM_POLICY_PENDING'));
});

test('public projection uses current nickname and game permissions without exposing private evidence', () => {
    const snapshot = assemble(fixture('arena-completed')).result;
    const digest = snapshot.inputDigest;
    const allowed = projectPublicTournamentResult(snapshot, {
        resolveNickname: id => id === 'user-a' ? 'AutumnKnight' : null,
        resolveGameRef: id => id === 'arena-game-1' ? 'approved-ref' : null
    });
    assert.equal(allowed.standings[0].rows[0].displayName, 'AutumnKnight');
    assert.deepEqual(allowed.games.map(row => row.ref), ['approved-ref']);
    assert.doesNotMatch(JSON.stringify(allowed), /user-[abc]|organizer-internal|arena-game-|joinedAt|inputDigest/u);

    const revoked = projectPublicTournamentResult(snapshot);
    assert.equal(revoked.standings[0].rows[0].displayName, 'Player');
    assert.equal(revoked.standings[0].rows[0].rank, allowed.standings[0].rows[0].rank);
    assert.deepEqual(revoked.games, []);
    assert.equal(revoked.podium, null);
    assert.equal(snapshot.inputDigest, digest);
});

test('personal projection returns only the session participant’s standings and authorized games', () => {
    const source = twoRoundDailyFixture();
    source.participants.push({ userId: 'registered-only', state: 'withdrawn' });
    const snapshot = assemble(source).result;
    const resolver = { resolveGameRef: gameId => gameId.replace('daily-group-', 'allowed-') };
    const finalist = projectPersonalTournamentResult(snapshot, 'user-a', resolver);
    const eliminated = projectPersonalTournamentResult(snapshot, 'user-d', resolver);
    assert.deepEqual(finalist.standings.map(row => row.roundNumber), [1, 2]);
    assert.deepEqual(finalist.games.map(row => row.ref), ['allowed-a-1', 'allowed-a-2', 'allowed-final-1', 'allowed-final-2']);
    assert.deepEqual(eliminated.standings.map(row => row.roundNumber), [1]);
    assert.deepEqual(eliminated.games.map(row => row.ref), ['allowed-a-1', 'allowed-a-2']);

    const registered = projectPersonalTournamentResult(snapshot, 'registered-only', resolver);
    assert.equal(registered.registrationState, 'withdrawn');
    assert.equal(registered.played, false);
    assert.deepEqual(registered.games, []);
    assert.equal(projectPersonalTournamentResult(snapshot, 'different-account', resolver), null);
});

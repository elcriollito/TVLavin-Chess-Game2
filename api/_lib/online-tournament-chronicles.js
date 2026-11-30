import { createHash } from 'node:crypto';

export const TOURNAMENT_RESULT_SCHEMA_VERSION = 'caissa-tournament-result-v1';
export const RANKING_POLICIES = Object.freeze({
    arena: 'arena-s001-persisted-rank-v1',
    daily: 'daily-rr-persisted-rank-v1'
});
const SCORING_CONTRACTS = Object.freeze({
    arena: 'arena-s001-2-1-0',
    daily: 'daily-rr-1-0.5-0-v1'
});

export function assembleFinalTournamentResult(input, { capturedAt = new Date().toISOString() } = {}) {
    const diagnostics = [];
    const tournament = input?.tournament || {};
    const format = tournament.format;
    if (!['arena', 'daily'].includes(format)) {
        add(diagnostics, 'UNSUPPORTED_FORMAT', 'tournament.format');
    }
    if (tournament.status !== 'completed') {
        add(diagnostics, 'TOURNAMENT_NOT_COMPLETED', 'tournament.status');
    }
    if (tournament.scoringContract != null && tournament.scoringContract !== SCORING_CONTRACTS[format]) {
        add(diagnostics, 'SCORING_CONTRACT_UNSUPPORTED', 'tournament.scoringContract');
    }
    const completedAt = utc(tournament.completedAt, diagnostics, 'tournament.completedAt');
    const normalizedCapturedAt = utc(capturedAt, diagnostics, 'capturedAt');
    const identity = normalizeIdentity(input?.identity, tournament, diagnostics);
    const participants = Array.isArray(input?.participants) ? input.participants : [];
    const participantIds = new Set(participants.map(row => row.userId));
    const games = normalizeGames(input?.games, tournament, input?.groups, participantIds, diagnostics);
    const standings = format === 'arena'
        ? buildArenaStandings(participants, diagnostics)
        : buildDailyStandings(input?.groups, diagnostics);

    if (!tournament.id) add(diagnostics, 'TOURNAMENT_ID_REQUIRED', 'tournament.id');
    if (!Number.isSafeInteger(tournament.version) || tournament.version < 1) {
        add(diagnostics, 'SOURCE_VERSION_INVALID', 'tournament.version');
    }
    if (!input?.sourceCompletionRef) {
        add(diagnostics, 'COMPLETION_EVIDENCE_REQUIRED', 'sourceCompletionRef');
    }

    const result = {
        tournamentId: tournament.id,
        revision: 1,
        schemaVersion: TOURNAMENT_RESULT_SCHEMA_VERSION,
        scoringContract: SCORING_CONTRACTS[format],
        rankingPolicyVersion: RANKING_POLICIES[format],
        sourceTournamentVersion: tournament.version,
        sourceCompletionRef: input?.sourceCompletionRef,
        completedAt,
        capturedAt: normalizedCapturedAt,
        format,
        name: String(tournament.name || ''),
        startsAt: utc(tournament.startsAt, diagnostics, 'tournament.startsAt'),
        timeControl: normalizeTimeControl(tournament, format),
        rated: tournament.rated === true,
        capacity: integer(tournament.capacity),
        registeredCount: participants.length,
        playedCount: new Set(standings.flatMap(scope => scope.rows
            .filter(row => row.played > 0).map(row => row.participantId))).size,
        countSemantics: {
            registeredCount: 'persisted tournament participants, including withdrawn registrations',
            playedCount: 'distinct persisted participants with at least one scored game'
        },
        rules: {
            finishingPolicy: tournament.finishingPolicy || (format === 'arena' ? 'finish_active_games' : null),
            endsAt: tournament.endsAt == null ? null : utc(tournament.endsAt, diagnostics, 'tournament.endsAt'),
            authority: 'persisted-final-rank'
        },
        identity,
        registrations: participants.map(row => ({
            participantId: row.userId, state: row.state ?? null
        })).sort((a, b) => String(a.participantId).localeCompare(String(b.participantId))),
        standings,
        games,
        podium: null,
        podiumPolicy: {
            status: 'pending-owner-approval',
            questions: format === 'daily'
                ? ['played-game eligibility', 'multiple terminal Daily groups']
                : ['played-game eligibility']
        }
    };
    result.inputDigest = digestResult(result);
    diagnostics.push(...validateFinalTournamentResult(result));
    return Object.freeze({
        ok: diagnostics.length === 0,
        result: diagnostics.length === 0 ? deepFreeze(result) : null,
        diagnostics: Object.freeze(diagnostics.map(deepFreeze))
    });
}

export function validateFinalTournamentResult(result) {
    const diagnostics = [];
    if (result?.schemaVersion !== TOURNAMENT_RESULT_SCHEMA_VERSION) {
        add(diagnostics, 'SCHEMA_VERSION_INVALID', 'schemaVersion');
    }
    if (!Number.isSafeInteger(result?.revision) || result.revision < 1) {
        add(diagnostics, 'REVISION_INVALID', 'revision');
    }
    if (result?.podium !== null) add(diagnostics, 'PODIUM_POLICY_PENDING', 'podium');
    if (!Array.isArray(result?.standings) || result.standings.length === 0) {
        add(diagnostics, 'STANDINGS_REQUIRED', 'standings');
    } else if (result.standings.every(scope => !Array.isArray(scope.rows) || scope.rows.length === 0)) {
        add(diagnostics, 'EMPTY_STANDINGS', 'standings');
    }
    const standings = Array.isArray(result?.standings) ? result.standings : [];
    const games = Array.isArray(result?.games) ? result.games : [];
    const registrations = Array.isArray(result?.registrations) ? result.registrations : [];
    const participantIds = new Set(registrations.map(row => row.participantId));
    if (participantIds.size !== registrations.length || [...participantIds].some(id => !id)) {
        add(diagnostics, 'REGISTRATION_ID_INVALID', 'registrations');
    }
    if (result?.format === 'daily') validateDailyProgression(standings, games, participantIds, diagnostics);
    for (const [scopeIndex, scope] of standings.entries()) {
        const ranks = new Set();
        const users = new Set();
        const gameTotals = aggregateGames(games, scope);
        const tieBreaks = scope.scope === 'group' ? dailyTieBreaks(games, scope, gameTotals) : null;
        const scale = result.format === 'arena' ? 2 : 1;
        for (const [rowIndex, row] of (scope.rows || []).entries()) {
            const path = `standings[${scopeIndex}].rows[${rowIndex}]`;
            if (users.has(row.participantId)) add(diagnostics, 'DUPLICATE_PARTICIPANT', `${path}.participantId`);
            if (ranks.has(row.rank)) add(diagnostics, 'DUPLICATE_RANK', `${path}.rank`);
            users.add(row.participantId);
            ranks.add(row.rank);
            if (row.played !== row.wins + row.draws + row.losses) {
                add(diagnostics, 'STANDING_TOTALS_MISMATCH', path);
            }
            const linkPoints = (row.wins * 2) + row.draws;
            if (row.pointsHalfUnits !== linkPoints * scale) {
                add(diagnostics, 'STANDING_POINTS_MISMATCH', `${path}.pointsHalfUnits`);
            }
            const totals = gameTotals.get(row.participantId) || emptyTotals();
            if (row.played !== totals.played || row.wins !== totals.wins || row.draws !== totals.draws
                || row.losses !== totals.losses || row.pointsHalfUnits !== totals.linkPoints * scale) {
                add(diagnostics, 'STANDING_GAME_TOTALS_MISMATCH', path);
            }
            if (tieBreaks && row.sonnebornBergerQuarterUnits !== (tieBreaks.get(row.participantId) || 0)) {
                add(diagnostics, 'DAILY_TIE_BREAK_MISMATCH', `${path}.sonnebornBergerQuarterUnits`);
            }
        }
        if (ranks.size > 0 && (Math.min(...ranks) !== 1 || Math.max(...ranks) !== ranks.size)) {
            add(diagnostics, 'RANKS_NOT_CONTIGUOUS', `standings[${scopeIndex}].rows`);
        }
    }
    if (result?.inputDigest && result.inputDigest !== digestResult(result)) {
        add(diagnostics, 'INPUT_DIGEST_MISMATCH', 'inputDigest');
    }
    return diagnostics;
}

function dailyTieBreaks(games, scope, totals) {
    const tieBreaks = new Map();
    for (const game of games) {
        if (!game.counted || game.groupId !== scope.groupId) continue;
        const { whiteParticipantId: white, blackParticipantId: black } = game;
        // Multiplying two half-unit values gives the result in quarter units.
        tieBreaks.set(white, (tieBreaks.get(white) || 0) + game.whitePointsHalfUnits * (totals.get(black)?.linkPoints || 0));
        tieBreaks.set(black, (tieBreaks.get(black) || 0) + game.blackPointsHalfUnits * (totals.get(white)?.linkPoints || 0));
    }
    return tieBreaks;
}

function aggregateGames(games, scope) {
    const totals = new Map();
    const scopedGames = scope.scope === 'group' ? games.filter(game => game.groupId === scope.groupId) : games;
    for (const game of scopedGames.filter(row => row.counted)) {
        const scale = scope.scope === 'tournament' ? 2 : 1;
        applyGameTotal(totals, game.whiteParticipantId, game.whitePointsHalfUnits / scale);
        applyGameTotal(totals, game.blackParticipantId, game.blackPointsHalfUnits / scale);
    }
    return totals;
}

function applyGameTotal(totals, participantId, linkPoints) {
    const total = totals.get(participantId) || emptyTotals();
    total.played += 1;
    total.linkPoints += linkPoints;
    total.wins += linkPoints === 2 ? 1 : 0;
    total.draws += linkPoints === 1 ? 1 : 0;
    total.losses += linkPoints === 0 ? 1 : 0;
    totals.set(participantId, total);
}

function emptyTotals() {
    return { played: 0, wins: 0, draws: 0, losses: 0, linkPoints: 0 };
}

function buildArenaStandings(participants, diagnostics) {
    const rows = participants.map((row, index) => normalizeStanding(row, {
        diagnostics, path: `participants[${index}]`, scope: 'tournament', includeJoinedAt: true
    }));
    return [{ scope: 'tournament', roundNumber: null, groupId: null, groupNumber: null, rows: canonicalRows(rows) }];
}

function buildDailyStandings(groups, diagnostics) {
    if (!Array.isArray(groups) || groups.length === 0) {
        add(diagnostics, 'DAILY_GROUPS_REQUIRED', 'groups');
        return [];
    }
    return [...groups].sort(groupOrder).map((group, groupIndex) => {
        if (group.state !== 'completed' || !group.completedAt) {
            add(diagnostics, 'DAILY_GROUP_NOT_TERMINAL', `groups[${groupIndex}]`);
        }
        const rows = (group.members || []).map((row, rowIndex) => normalizeStanding(row, {
            diagnostics,
            path: `groups[${groupIndex}].members[${rowIndex}]`,
            scope: 'group',
            includeDaily: true
        }));
        return {
            scope: 'group',
            roundNumber: integer(group.roundNumber),
            groupId: group.id,
            groupNumber: integer(group.groupNumber),
            qualifierCount: integer(group.qualifierCount),
            completedAt: utc(group.completedAt, diagnostics, `groups[${groupIndex}].completedAt`),
            rows: canonicalRows(rows)
        };
    });
}

function validateDailyProgression(standings, games, participantIds, diagnostics) {
    const rounds = new Map();
    const groupIds = new Set();
    const matchups = new Map();
    for (const game of games.filter(game => game.counted)) {
        const groupGames = matchups.get(game.groupId) || new Map();
        const pair = JSON.stringify([game.whiteParticipantId, game.blackParticipantId]);
        groupGames.set(pair, (groupGames.get(pair) || 0) + 1);
        matchups.set(game.groupId, groupGames);
    }
    for (const [index, group] of standings.entries()) {
        const path = `standings[${index}]`;
        if (!group.groupId || groupIds.has(group.groupId) || !(group.roundNumber > 0)
            || !(group.groupNumber > 0)) {
            add(diagnostics, 'DAILY_GROUP_IDENTITY_INVALID', path);
        }
        groupIds.add(group.groupId);
        const round = rounds.get(group.roundNumber) || { members: new Set(), qualifiers: new Set(), groups: new Set() };
        if (round.groups.has(group.groupNumber)) add(diagnostics, 'DAILY_GROUP_NUMBER_DUPLICATE', path);
        round.groups.add(group.groupNumber);
        rounds.set(group.roundNumber, round);

        if (!(group.qualifierCount > 0) || group.qualifierCount >= group.rows.length) {
            add(diagnostics, 'DAILY_QUALIFIER_COUNT_INVALID', path);
        }
        const groupGames = matchups.get(group.groupId) || new Map();
        if (groupGames.size !== group.rows.length * (group.rows.length - 1)
            || [...groupGames.values()].some(count => count !== 1)) {
            add(diagnostics, 'DAILY_PAIRINGS_INCOMPLETE', path);
        }
        for (const row of group.rows) {
            if (!participantIds.has(row.participantId) || round.members.has(row.participantId)) {
                add(diagnostics, 'DAILY_ROUND_MEMBERSHIP_INVALID', path);
            }
            round.members.add(row.participantId);
            if (row.qualified !== (row.rank <= group.qualifierCount)) {
                add(diagnostics, 'DAILY_QUALIFICATION_MISMATCH', path);
            }
            if (row.qualified) round.qualifiers.add(row.participantId);
        }
    }
    for (let roundNumber = 1; roundNumber <= rounds.size; roundNumber += 1) {
        const round = rounds.get(roundNumber);
        const previous = rounds.get(roundNumber - 1);
        if (!round || (roundNumber > 1 && (!previous || previous.qualifiers.size !== round.members.size
            || [...previous.qualifiers].some(id => !round.members.has(id))))) {
            add(diagnostics, 'DAILY_ROUND_ADVANCEMENT_MISMATCH', `rounds[${roundNumber}]`);
        }
    }
    if (rounds.get(rounds.size)?.qualifiers.size > 1) {
        add(diagnostics, 'DAILY_NEXT_ROUND_REQUIRED', 'standings');
    }
}

function normalizeStanding(row, { diagnostics, path, includeJoinedAt = false, includeDaily = false }) {
    const played = integer(row.gamesPlayed);
    const wins = integer(row.wins);
    const draws = integer(row.draws);
    const losses = integer(row.losses);
    const pointsHalfUnits = exactUnits(row.score, 2, diagnostics, `${path}.score`);
    const rank = integer(row.rank);
    if (!row.userId) add(diagnostics, 'PARTICIPANT_ID_REQUIRED', `${path}.userId`);
    if (!Number.isSafeInteger(rank) || rank < 1) add(diagnostics, 'RANK_INVALID', `${path}.rank`);
    if ([played, wins, draws, losses].some(value => !Number.isSafeInteger(value) || value < 0)) {
        add(diagnostics, 'STANDING_COUNTS_INVALID', path);
    }
    return {
        participantId: row.userId,
        rank,
        played,
        wins,
        draws,
        losses,
        pointsHalfUnits,
        ...(includeJoinedAt ? { joinedAt: utc(row.joinedAt, diagnostics, `${path}.joinedAt`) } : {}),
        ...(includeDaily ? {
            seed: integer(row.seed),
            qualified: row.qualified === true,
            sonnebornBergerQuarterUnits: exactUnits(row.tieBreak, 4, diagnostics, `${path}.tieBreak`)
        } : {})
    };
}

function normalizeGames(source, tournament, groups, participantIds, diagnostics) {
    const byId = new Map();
    const groupById = new Map((groups || []).map(group => [group.id, group]));
    const arena = tournament.format === 'arena';
    const strictDeadline = arena && tournament.finishingPolicy === 'abort_at_deadline';
    const cutoff = strictDeadline ? utc(tournament.endsAt, diagnostics, 'tournament.endsAt') : null;
    for (const [index, game] of (source || []).entries()) {
        const path = `games[${index}]`;
        if (!game?.id) {
            add(diagnostics, 'GAME_ID_REQUIRED', `${path}.id`);
            continue;
        }
        const signature = stableStringify(pickGameEvidence(game));
        if (byId.has(game.id)) {
            if (byId.get(game.id).signature !== signature) add(diagnostics, 'CONTRADICTORY_GAME_DUPLICATE', path);
            continue;
        }
        const group = groupById.get(game.groupId);
        const allowed = arena ? participantIds : new Set(group?.members?.map(row => row.userId));
        if (!allowed.has(game.whiteUserId) || !allowed.has(game.blackUserId)
            || game.whiteUserId === game.blackUserId
            || (game.tournamentId != null && game.tournamentId !== tournament.id)
            || (arena ? game.groupId != null || game.roundNumber != null
                : !group || integer(game.roundNumber) !== integer(group.roundNumber))) {
            add(diagnostics, 'GAME_SCOPE_MISMATCH', path);
        }
        const counted = Boolean(game.scoredAt);
        const expected = pointsFor(game.result);
        const completedAt = utc(game.completedAt, diagnostics, `${path}.completedAt`);
        if (game.status !== 'completed' && game.status !== 'aborted') {
            add(diagnostics, 'GAME_NOT_TERMINAL', path);
        }
        if (game.status === 'completed' && !expected) add(diagnostics, 'GAME_RESULT_INVALID', path);
        if (game.status === 'completed' && expected && !counted) add(diagnostics, 'COMPLETED_GAME_NOT_SCORED', path);
        if (counted && (!expected || expected[0] !== game.whitePoints || expected[1] !== game.blackPoints)) {
            add(diagnostics, 'GAME_POINTS_MISMATCH', path);
        }
        if (strictDeadline && counted && cutoff && completedAt
            && timestampOrderKey(completedAt) >= timestampOrderKey(cutoff)) {
            add(diagnostics, 'GAME_AT_OR_AFTER_DEADLINE', path);
        }
        if (game.status === 'aborted' && (!strictDeadline || !cutoff || completedAt !== cutoff
            || game.result !== null || counted || game.termination !== 'tournament_deadline'
            || game.whitePoints != null || game.blackPoints != null)) {
            add(diagnostics, 'INVALID_DEADLINE_ABORT', path);
        }
        byId.set(game.id, {
            signature,
            row: {
                gameId: game.id,
                tournamentId: tournament.id,
                groupId: game.groupId || null,
                roundNumber: game.roundNumber ?? null,
                whiteParticipantId: game.whiteUserId,
                blackParticipantId: game.blackUserId,
                result: game.result ?? null,
                termination: game.termination || null,
                completedAt,
                counted,
                scoredAt: counted ? utc(game.scoredAt, diagnostics, `${path}.scoredAt`) : null,
                whitePointsHalfUnits: game.whitePoints == null ? null : game.whitePoints * (arena ? 2 : 1),
                blackPointsHalfUnits: game.blackPoints == null ? null : game.blackPoints * (arena ? 2 : 1)
            }
        });
    }
    return [...byId.values()].map(value => value.row).sort((a, b) => a.gameId.localeCompare(b.gameId));
}

function normalizeIdentity(raw = {}, tournament, diagnostics) {
    const classification = raw.classification || tournament.source;
    const source = raw.source || tournament.source;
    if (!['official', 'community'].includes(classification)) add(diagnostics, 'CLASSIFICATION_INVALID', 'identity.classification');
    if (classification !== source || source !== tournament.source
        || (classification === 'community' && raw.seriesKind === 'official')) {
        add(diagnostics, 'IDENTITY_SOURCE_CONFLICT', 'identity.source');
    }
    if (classification === 'official' && (!raw.seriesId || raw.seriesKind !== 'official')) {
        add(diagnostics, 'OFFICIAL_SERIES_UNVERIFIED', 'identity.seriesId');
    }
    return {
        classification,
        source,
        seriesId: raw.seriesId || null,
        seriesKind: raw.seriesKind || null,
        organizerRef: raw.organizerRef || null
    };
}

function normalizeTimeControl(tournament, format) {
    return format === 'daily'
        ? { daysPerMove: integer(tournament.daysPerMove) }
        : { pool: tournament.pool || null, baseMs: integer(tournament.baseMs), incrementMs: integer(tournament.incrementMs) };
}

function digestResult(result) {
    const { capturedAt, revision, inputDigest, podium, podiumPolicy, ...evidence } = result || {};
    return createHash('sha256').update(stableStringify(evidence)).digest('hex');
}

function canonicalRows(rows) {
    return rows.sort((a, b) => a.rank - b.rank || String(a.participantId).localeCompare(String(b.participantId)));
}

function groupOrder(a, b) {
    return Number(a.roundNumber) - Number(b.roundNumber) || Number(a.groupNumber) - Number(b.groupNumber)
        || String(a.id).localeCompare(String(b.id));
}

function pickGameEvidence(game) {
    return {
        id: game.id, tournamentId: game.tournamentId ?? null, groupId: game.groupId || null,
        roundNumber: game.roundNumber ?? null, whiteUserId: game.whiteUserId,
        blackUserId: game.blackUserId, result: game.result ?? null, status: game.status,
        termination: game.termination || null, completedAt: game.completedAt,
        scoredAt: game.scoredAt || null, whitePoints: game.whitePoints ?? null,
        blackPoints: game.blackPoints ?? null
    };
}

function pointsFor(result) {
    if (result === '1-0') return [2, 0];
    if (result === '0-1') return [0, 2];
    if (result === '1/2-1/2') return [1, 1];
    return null;
}

function exactUnits(value, multiplier, diagnostics, path) {
    const units = Number(value) * multiplier;
    if (!(typeof value === 'number' || (typeof value === 'string' && value.trim()))
        || !Number.isSafeInteger(units) || units < 0) add(diagnostics, 'NON_EXACT_NUMBER', path);
    return units;
}

function integer(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
}

function utc(value, diagnostics, path) {
    const timestamp = Date.parse(value || '');
    if (!Number.isFinite(timestamp)) {
        add(diagnostics, 'INVALID_TIMESTAMP', path);
        return null;
    }
    const iso = new Date(timestamp).toISOString();
    // Date preserves milliseconds. Keep PostgreSQL's remaining three digits
    // while still canonicalizing the timezone and millisecond-only evidence.
    const fraction = typeof value === 'string'
        ? value.match(/T\d{2}:\d{2}:\d{2}\.\d{3}(\d{1,3})(?=Z$|[+-]\d{2}:?\d{2}$)/u)?.[1]
        : null;
    const micros = fraction?.padEnd(3, '0');
    return micros && micros !== '000' ? iso.slice(0, -1) + micros + 'Z' : iso;
}

function timestampOrderKey(value) {
    return value.replace(/\.(\d+)Z$/u, (_, fraction) => '.' + fraction.padEnd(6, '0') + 'Z');
}

function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function add(diagnostics, code, path) {
    diagnostics.push({ code, path });
}

function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
    return value;
}

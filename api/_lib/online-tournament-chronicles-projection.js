import { validatePublicNickname } from '../../js/identity/public-nickname-policy.js';

// Resolvers are provided by the server for the current reader. They return only
// currently permitted names and opaque references accepted by the game route.
export function projectPublicTournamentResult(snapshot, { resolveNickname, resolveGameRef } = {}) {
    return {
        ...eventDetails(snapshot),
        standings: snapshot.standings.map(scope => ({
            ...scopeDetails(scope),
            rows: scope.rows.map(row => ({
                ...standingDetails(row, snapshot.format),
                displayName: publicNickname(resolveNickname?.(row.participantId))
            }))
        })),
        games: authorizedGames(snapshot.games, resolveGameRef)
    };
}

// The caller derives participantId from the authenticated session.
export function projectPersonalTournamentResult(snapshot, participantId, { resolveGameRef } = {}) {
    if (!participantId) return null;
    const registration = snapshot.registrations.find(row => row.participantId === participantId);
    if (!registration) return null;
    const standings = [];
    for (const scope of snapshot.standings) {
        const row = scope.rows.find(candidate => candidate.participantId === participantId);
        if (row) standings.push({ ...scopeDetails(scope), ...standingDetails(row, snapshot.format) });
    }
    return {
        ...eventDetails(snapshot),
        registrationState: registration.state,
        played: standings.some(row => row.played > 0),
        standings,
        games: authorizedGames(snapshot.games.filter(game =>
            game.whiteParticipantId === participantId || game.blackParticipantId === participantId), resolveGameRef)
    };
}

function eventDetails(snapshot) {
    return {
        tournamentId: snapshot.tournamentId, revision: snapshot.revision,
        name: snapshot.name, format: snapshot.format, classification: snapshot.identity.classification,
        startsAt: snapshot.startsAt, completedAt: snapshot.completedAt,
        timeControl: snapshot.format === 'daily'
            ? { daysPerMove: snapshot.timeControl.daysPerMove }
            : {
                pool: snapshot.timeControl.pool, baseMs: snapshot.timeControl.baseMs,
                incrementMs: snapshot.timeControl.incrementMs
            },
        rated: snapshot.rated, registeredCount: snapshot.registeredCount,
        playedCount: snapshot.playedCount, podium: null
    };
}

function scopeDetails(scope) {
    return { scope: scope.scope, roundNumber: scope.roundNumber, groupNumber: scope.groupNumber };
}

function standingDetails(row, format) {
    return {
        rank: row.rank, played: row.played, wins: row.wins, draws: row.draws,
        losses: row.losses, pointsHalfUnits: row.pointsHalfUnits,
        ...(format === 'daily' ? {
            qualified: row.qualified, sonnebornBergerQuarterUnits: row.sonnebornBergerQuarterUnits
        } : {})
    };
}

function authorizedGames(games, resolveGameRef) {
    const authorized = [];
    for (const game of games) {
        const permission = resolveGameRef?.(game.gameId);
        const ref = typeof permission === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(permission) ? permission : null;
        if (!ref && permission?.summary !== true) continue;
        authorized.push({
            ref, roundNumber: game.roundNumber, completedAt: game.completedAt,
            result: game.result, termination: game.termination
        });
    }
    return authorized;
}

function publicNickname(candidate) {
    if (typeof candidate !== 'string') return 'Player';
    const validated = validatePublicNickname(candidate);
    return validated.ok ? validated.value : 'Player';
}

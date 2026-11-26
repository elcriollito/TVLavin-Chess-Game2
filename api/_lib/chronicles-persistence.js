import { assembleFinalTournamentResult } from './online-tournament-chronicles.js';

export function createChroniclesPublisher({
    transaction, readCanonical, authorizeCorrection = async () => false, now = () => new Date().toISOString()
}) {
    return async (tournamentId, correction) => {
        if (correction && (!validCorrection(correction) || !await authorizeCorrection(correction, tournamentId))) {
            return { status: 'correction-denied' };
        }
        for (let attempt = 0; ; attempt++) {
            try {
                return await transaction(tournamentId, async tx => {
                    if (correction) {
                        const previous = await tx.findCorrection(correction.id);
                        if (previous) return sameCorrection(previous, correction)
                            ? { status: 'unchanged', snapshot: previous.snapshot }
                            : { status: 'conflict' };
                    }
                    const current = await tx.current();
                    const evidence = await readCanonical(tx, tournamentId);
                    if (!evidence) return { status: 'pending', diagnostics: [{ code: 'NO_CANONICAL_EVIDENCE' }] };
                    if (evidence.tournament?.id !== tournamentId) {
                        return { status: 'pending', diagnostics: [{ code: 'CANONICAL_TOURNAMENT_MISMATCH' }] };
                    }
                    const assembled = assembleFinalTournamentResult(evidence, { capturedAt: now() });
                    if (!assembled.ok) return { status: 'pending', diagnostics: assembled.diagnostics };
                    if (current?.inputDigest === assembled.result.inputDigest) return { status: 'unchanged', snapshot: current };
                    if ((current && (!correction || correction.expectedRevision !== current.revision))
                        || (!current && correction)) return { status: 'conflict' };

                    const snapshot = Object.freeze({ ...assembled.result, revision: current ? current.revision + 1 : 1 });
                    await tx.insert(snapshot, correction ?? null);
                    await tx.publish(snapshot.revision);
                    return { status: 'published', snapshot };
                });
            } catch (error) {
                if (attempt >= 3 || !['40001', '40P01', '55P03'].includes(error.code)) throw error;
                await new Promise(resolve => setTimeout(resolve, 10 * (attempt + 1)));
            }
        }
    };
}

function validCorrection(value) {
    return ['id', 'actor', 'reason', 'evidence'].every(key => typeof value[key] === 'string'
        && value[key].trim().length > 0 && value[key].length <= 1000)
        && Number.isSafeInteger(value.expectedRevision) && value.expectedRevision > 0;
}

function sameCorrection(stored, requested) {
    return ['actor', 'reason', 'evidence', 'expectedRevision'].every(key => stored[key] === requested[key]);
}

export function createPostgresChroniclesTransaction(pool) {
    return async (id, work) => {
        const client = await pool.connect();
        const query = (sql, params) => client.query(sql, params);
        try {
            await query('BEGIN ISOLATION LEVEL SERIALIZABLE');
            await query("SET LOCAL lock_timeout = '2s'");
            // Match the Prime Time Arena writer lock. Serializable evidence reads
            // also cover the Daily writer, which uses its own row lock order.
            await query('select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text,701101))', [id]);
            const result = await work({
                query,
                async current() {
                    const result = await query(`
                        select r.snapshot from caissa_online_private.chronicles_current c
                        join caissa_online_private.chronicles_revision r using (tournament_id, revision)
                        where c.tournament_id = $1`, [id]);
                    return result.rows[0]?.snapshot;
                },
                async findCorrection(correctionId) {
                    const result = await query(`
                        select snapshot, predecessor as "expectedRevision", correction_actor as actor,
                        correction_reason as reason, correction_evidence as evidence
                        from caissa_online_private.chronicles_revision
                        where tournament_id = $1 and correction_id = $2`, [id, correctionId]);
                    return result.rows[0];
                },
                insert(snapshot, correction) {
                    return query(`
                        insert into caissa_online_private.chronicles_revision
                            (tournament_id, revision, digest, completed_at, captured_at, snapshot,
                             predecessor, correction_id, correction_actor, correction_reason, correction_evidence)
                        values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`, [
                        id, snapshot.revision, snapshot.inputDigest, snapshot.completedAt, snapshot.capturedAt,
                        JSON.stringify(snapshot), correction?.expectedRevision ?? null, correction?.id ?? null,
                        correction?.actor ?? null, correction?.reason ?? null, correction?.evidence ?? null
                    ]).catch(error => {
                        // A SERIALIZABLE transaction waiting for the advisory lock
                        // can still have a snapshot from before the winning insert.
                        if (error.code === '23505') error.code = '40001';
                        throw error;
                    });
                },
                publish(revision) {
                    return query(`
                        insert into caissa_online_private.chronicles_current (tournament_id, revision)
                        values ($1, $2)
                        on conflict (tournament_id) do update set revision = excluded.revision`, [id, revision]);
                }
            });
            await query('COMMIT');
            return result;
        } catch (error) {
            try { await query('ROLLBACK'); } catch { /* preserve the original failure */ }
            throw error;
        } finally {
            client.release();
        }
    };
}

export async function readCanonicalTournament(tx, id) {
    const { rows: [source] } = await tx.query(`
        select t.id, t.version, t.status, t.name, t.source, t.rated, t.capacity,
            case when t.play_category = 'daily' then 'daily' else 'arena' end as format,
            t.starts_at as "startsAt", t.ends_at as "endsAt", t.completed_at as "completedAt",
            t.pool, t.base_ms as "baseMs", t.increment_ms as "incrementMs",
            t.days_per_move as "daysPerMove", t.series_id as "seriesId", s.series_kind as "seriesKind",
            t.owner_user_id as "organizerRef", t.finishing_policy as "finishingPolicy",
            case when t.play_category = 'daily' then 'daily-rr-1-0.5-0-v1' else t.scoring_contract end as "scoringContract",
            (select e.event_id from public.caissa_online_arena_events e
             where e.tournament_id = t.id and e.event_type = 'tournament.completed'
             order by e.id desc limit 1) as "completionEvent"
        from public.caissa_online_tournaments t
        left join public.caissa_online_tournament_series s on s.id = t.series_id
        where t.id = $1 and (t.play_category = 'daily'
          or (t.format = 'arena' and t.configuration->>'betaSeason' = 'S001'))`, [id]);
    if (!source || source.status !== 'completed' || !source.completedAt) return null;
    const { rows: participants } = await tx.query(`
        select user_id as "userId", state, rank, score, joined_at as "joinedAt",
            games_played as "gamesPlayed", wins, draws, losses
        from public.caissa_online_tournament_participants where tournament_id = $1`, [id]);
    const { rows: games } = await tx.query(`
        select g.id, l.tournament_id as "tournamentId", l.daily_group_id as "groupId",
            case when l.daily_group_id is not null then l.round end as "roundNumber",
            g.white_user_id as "whiteUserId", g.black_user_id as "blackUserId", g.status, g.result,
            g.termination, g.completed_at as "completedAt", l.scored_at as "scoredAt",
            l.white_points as "whitePoints", l.black_points as "blackPoints"
        from public.caissa_online_tournament_games l
        join public.caissa_online_games g on g.id = l.game_id
        where l.tournament_id = $1`, [id]);
    const groups = source.format === 'daily' ? (await tx.query(`
        select g.id, g.round_number as "roundNumber", g.group_number as "groupNumber",
            g.qualifier_count as "qualifierCount", g.state, g.completed_at as "completedAt",
            (select coalesce(jsonb_agg(jsonb_build_object(
                'userId', m.user_id, 'seed', m.seed, 'rank', m.rank, 'score', m.score,
                'tieBreak', m.tie_break, 'gamesPlayed', m.games_played, 'wins', m.wins,
                'draws', m.draws, 'losses', m.losses, 'qualified', m.qualified)), '[]'::jsonb)
             from public.caissa_online_daily_group_members m where m.group_id = g.id) as members
        from public.caissa_online_daily_groups g where g.tournament_id = $1`, [id])).rows : [];
    // Normalize the driver Date objects before the digest or deadline comparisons.
    const dates = row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, value instanceof Date ? value.toISOString() : value]));
    const completionRef = source.completionEvent || (source.format === 'daily'
        ? 'daily-complete:' + source.id + ':' + source.version : null);
    return {
        tournament: dates(source), participants: participants.map(dates), games: games.map(dates), groups: groups.map(dates),
        sourceCompletionRef: completionRef,
        identity: { source: source.source, seriesId: source.seriesId, seriesKind: source.seriesKind, organizerRef: source.organizerRef }
    };
}

export async function simulateChroniclesBackfill({ list, inspect, cursor = null, limit = 100 }) {
    const pageSize = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 250) : 100;
    const candidates = await list({ cursor, limit: pageSize + 1 });
    const page = candidates.slice(0, pageSize);
    const report = [];
    for (const row of page) {
        const { evidence, current } = await inspect(row.id);
        const assembled = evidence ? assembleFinalTournamentResult(evidence) : null;
        const status = !assembled?.ok ? 'pending' : !current ? 'candidate'
            : current.inputDigest === assembled.result.inputDigest ? 'unchanged' : 'conflict';
        report.push({ id: row.id, status, diagnostics: assembled?.diagnostics ?? [{ code: 'NO_CANONICAL_EVIDENCE' }] });
    }
    const last = page.at(-1);
    return { report, nextCursor: candidates.length > page.length ? { completedAt: last.completedAt, id: last.id } : null };
}

export async function listPostgresChroniclesBackfill(query, { cursor, limit }) {
    const { rows } = await query(`
        select id, to_char(completed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "completedAt"
        from public.caissa_online_tournaments
        where status = 'completed' and completed_at is not null
          and (play_category = 'daily' or (format = 'arena' and configuration->>'betaSeason' = 'S001'))
          and ($1::timestamptz is null or (completed_at, id) > ($1::timestamptz, $2::uuid))
        order by completed_at, id limit $3`, [cursor?.completedAt ?? null, cursor?.id ?? null, limit]);
    return rows;
}

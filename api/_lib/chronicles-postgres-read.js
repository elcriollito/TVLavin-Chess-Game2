import { createChroniclesReader } from './chronicles-read.js';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

// Compose with a server connection, the verified session resolver, and the
// current identity and game authorization policies.
export function createPostgresChroniclesReader({
    query, authenticate = async () => null,
    mayShowTournament = async row => row.visibility === 'public', permissions, readGame, dailyPlayable,
    allowedTournamentIds
}) {
    const scope = allowedTournamentIds ? [...allowedTournamentIds] : null;
    // Use the verified internal user ID. Keep the tournament owner and active
    // registrations eligible for the private directory and direct detail.
    const viewerAccess = `($2::uuid is not null and (
        t.owner_user_id = $2 or exists (
            select 1 from public.caissa_online_tournament_participants p
            where p.tournament_id = t.id and p.user_id = $2 and p.state <> 'withdrawn'
        )
    ))`;
    return createChroniclesReader({
        async getViewer(req) {
            const session = await authenticate(req);
            if (session?.status === 503) return { unavailable: true };
            if (!session?.authenticated || !session.userId) return null;
            const { rows } = await query('select id from public.users where clerk_id = $1', [session.userId]);
            return { participantId: rows[0]?.id ?? null };
        },
        async readEvents({ view, subject, tournamentId = null }) {
            if (tournamentId && !UUID.test(tournamentId)) return [];
            const { rows } = await query(`
                select t.id as "tournamentId", t.name, t.source as classification, t.visibility,
                    t.configuration->'publicDirectory' as "publicDirectory", ${viewerAccess} as "viewerHasAccess", t.status,
                    s.series_kind as "seriesKind",
                    case when t.play_category = 'daily' then 'daily' else 'arena' end as format,
                    t.starts_at as "startsAt", t.completed_at as "completedAt", t.cancelled_at as "cancelledAt",
                    t.registration_closes_at as "registrationClosesAt", t.days_per_move as "daysPerMove",
                    t.group_size as "groupSize", t.qualifiers_per_group as "qualifiersPerGroup",
                    case when t.play_category = 'daily' then t.days_per_move || case when t.days_per_move = 1
                          then ' day per move' else ' days per move' end
                        else initcap(t.pool) end as pace, (c.revision is not null) as certified
                from public.caissa_online_tournaments t
                left join public.caissa_online_tournament_series s on s.id = t.series_id
                left join caissa_online_private.chronicles_current c on c.tournament_id = t.id
                left join caissa_online_private.chronicles_revision r
                    on r.tournament_id = c.tournament_id and r.revision = c.revision
                where ($3::uuid[] is null or t.id = any($3::uuid[]))
                  and ($4::uuid is null or t.id = $4)
                  and (t.play_category = 'daily' or (t.format = 'arena' and t.configuration->>'betaSeason' = 'S001'))
                  and case when $1 = 'personal' then
                    (r.snapshot->'registrations') @> jsonb_build_array(jsonb_build_object('participantId', $2::uuid::text))
                    when $1 = 'daily' then t.play_category = 'daily'
                    else t.status in ('completed', 'cancelled') end
                order by coalesce(t.completed_at, t.cancelled_at, t.starts_at) desc, t.id desc`, [view, subject, scope, tournamentId]);
            const visible = [];
            for (const row of rows) {
                const identityMatches = (row.classification === 'official') === (row.seriesKind === 'official');
                if (view === 'personal' || (identityMatches && await mayShowTournament(row, { view }))) {
                    visible.push(Object.fromEntries(Object.entries(row).map(([key, value]) =>
                        [key, value instanceof Date ? value.toISOString() : value])));
                }
            }
            return visible;
        },
        async readDailyParticipation(subject, tournamentIds) {
            if (!tournamentIds.length) return new Map();
            const { rows } = await query(`
                select tournament_id, state from public.caissa_online_tournament_participants
                where user_id = $1 and tournament_id = any($2::uuid[])`, [subject, tournamentIds]);
            return new Map(rows.map(row => [row.tournament_id, row.state]));
        },
        async readSnapshot(id, subject, { personal = false } = {}) {
            if (allowedTournamentIds && !allowedTournamentIds.has(id)) return null;
            if (!UUID.test(id)) return null;
            const { rows: [row] } = await query(`
                select r.snapshot, t.visibility, t.id as "tournamentId", t.source as classification,
                       t.configuration->'publicDirectory' as "publicDirectory", ${viewerAccess} as "viewerHasAccess", s.series_kind as "seriesKind"
                from caissa_online_private.chronicles_current c
                join caissa_online_private.chronicles_revision r using (tournament_id, revision)
                join public.caissa_online_tournaments t on t.id = c.tournament_id
                left join public.caissa_online_tournament_series s on s.id = t.series_id
                where c.tournament_id = $1`, [id, subject ?? null]);
            if (!row) return null;
            if (personal) return row.snapshot;
            const identityMatches = (row.classification === 'official') === (row.seriesKind === 'official');
            return identityMatches && await mayShowTournament(row, { view: 'detail' }) ? row.snapshot : null;
        },
        permissions, dailyPlayable,
        readGame
    });
}

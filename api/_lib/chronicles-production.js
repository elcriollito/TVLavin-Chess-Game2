import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { createAuthenticateRequest } from './auth.js';
import { isDailyEnabled } from './online-daily.js';
import { createPostgresChroniclesReader } from './chronicles-postgres-read.js';
import { createChroniclesPublisher, createPostgresChroniclesTransaction, readCanonicalTournament } from './chronicles-persistence.js';

const PROJECT = 'prj_SU3FQKbxjztMccLO5TYBSpU6XvDf';
const BACKEND = 'jczauvkfkweuvdpurpem';
const ROLE = 'caissa_chronicles_s003_production';
const ISSUER = 'https://clerk.caissa-chess.org';
const ORIGIN = 'https://www.caissa-chess.org';
let runtime;

export function resolveChroniclesProduction(env) {
    if (env.VERCEL_ENV !== 'production' || env.VERCEL_PROJECT_ID !== PROJECT
        || env.CAISSA_CHRONICLES_PRODUCTION !== '1'
        || env.SUPABASE_URL?.replace(/\/$/u, '') !== 'https://' + BACKEND + '.supabase.co'
        || env.CAISSA_CLERK_AUTHORITY !== 'production'
        || !env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith('pk_live_')
        || !env.CLERK_SECRET_KEY?.startsWith('sk_live_')) return null;
    const frontend = Buffer.from(env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.slice(8), 'base64url').toString('utf8');
    if (frontend !== new URL(ISSUER).hostname + '$') return null;

    let url;
    try { url = new URL(env.CAISSA_CHRONICLES_DATABASE_URL); } catch { return null; }
    const direct = url.hostname === 'db.' + BACKEND + '.supabase.co' && url.username === ROLE;
    const pooler = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/u.test(url.hostname)
        && url.username === ROLE + '.' + BACKEND;
    if (url.protocol !== 'postgresql:' || url.pathname !== '/postgres' || !url.password
        || (url.port || '5432') !== '5432' || url.search || url.hash || (!direct && !pooler)) return null;
    return { url };
}

function canViewTournament(row, { view }) {
    const publiclyVisible = row.visibility === 'public' && row.publicDirectory !== false;
    return publiclyVisible || (view !== 'archive' && row.viewerHasAccess === true);
}

export function createChroniclesProductionRuntime({ pool, authenticate, dailyPlayable, onRetry = () => {} }) {
    const query = pool.query.bind(pool);
    const reader = createPostgresChroniclesReader({
        query, authenticate, dailyPlayable, mayShowTournament: canViewTournament
    });
    const publish = createChroniclesPublisher({
        transaction: createPostgresChroniclesTransaction(pool), readCanonical: readCanonicalTournament
    });

    return {
        reader,
        async drain() {
            // The queue only contains new, canonically completed tournaments.
            // A crash between writing a revision and acknowledging the queue is safe.
            const { rows } = await query(`
                select tournament_id from caissa_online_private.chronicles_pending
                where published_revision is null and next_attempt_at <= clock_timestamp()
                order by next_attempt_at, tournament_id limit 4`);
            const result = { published: 0, unchanged: 0, deferred: 0 };
            for (const { tournament_id: id } of rows) {
                let outcome;
                try { outcome = await publish(id); } catch { /* Retry independently of game scoring. */ }
                if (outcome?.status === 'published' || outcome?.status === 'unchanged') {
                    await query(`
                        update caissa_online_private.chronicles_pending
                        set published_revision = $2, last_error = null
                        where tournament_id = $1 and published_revision is null`, [id, outcome.snapshot.revision]);
                    result[outcome.status]++;
                } else {
                    const error = outcome?.status === 'conflict' ? 'EVIDENCE_CONFLICT'
                        : outcome?.status === 'pending' ? 'EVIDENCE_PENDING' : 'PUBLISH_UNAVAILABLE';
                    await query(`
                        update caissa_online_private.chronicles_pending
                        set attempts = attempts + 1, last_error = $2,
                            next_attempt_at = clock_timestamp() + least(attempts + 1, 30) * interval '1 minute'
                        where tournament_id = $1 and published_revision is null`, [id, error]);
                    onRetry(error);
                    result.deferred++;
                }
            }
            return result;
        }
    };
}

export function getChroniclesProduction() {
    if (runtime !== undefined) return runtime;
    const config = resolveChroniclesProduction(process.env);
    if (!config) return (runtime = null);
    const pool = new pg.Pool({
        connectionString: config.url.toString(),
        ssl: { rejectUnauthorized: true, ...(process.env.CAISSA_CHRONICLES_DATABASE_CA
            ? { ca: process.env.CAISSA_CHRONICLES_DATABASE_CA } : {}) },
        connectionTimeoutMillis: 2500, statement_timeout: 3000, max: 2
    });
    pool.on('error', () => console.warn('chronicles_production_idle_connection_error'));
    const authenticate = createAuthenticateRequest({
        allowSessionCookie: true,
        env: { ...process.env, CAISSA_CLERK_ISSUER: ISSUER,
            CAISSA_CLERK_AUTHORIZED_PARTIES: ORIGIN, CAISSA_BROWSER_ORIGINS: ORIGIN }
    });
    runtime = createChroniclesProductionRuntime({
        pool, authenticate, dailyPlayable: isDailyEnabled('production', process.env),
        onRetry: code => console.warn('chronicles_production_retry', code)
    });
    return runtime;
}

export function authorizeChroniclesScheduler(presented, expected) {
    if (typeof presented !== 'string' || !/^[a-zA-Z0-9_-]{43,128}$/u.test(expected || '')) return false;
    const actual = Buffer.from(presented);
    const secret = Buffer.from('Bearer ' + expected);
    return actual.length === secret.length && timingSafeEqual(actual, secret);
}

import pg from 'pg';
import { authenticateBrowserRequest, chroniclesPreviewOrigin } from './auth.js';
import { createPostgresChroniclesReader } from './chronicles-postgres-read.js';
import { createChroniclesPublisher, createPostgresChroniclesTransaction, readCanonicalTournament } from './chronicles-persistence.js';

const TEST_BACKEND = 'imtwlzicxaaqjyvrkdsv';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
let runtime;

export function resolveChroniclesPreview(env) {
    if (!chroniclesPreviewOrigin(env)) return null;
    const ids = (env.CAISSA_CHRONICLES_TOURNAMENT_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
    if (!ids.length || !ids.every(id => UUID.test(id))) return null;

    let url;
    try { url = new URL(env.CAISSA_CHRONICLES_DATABASE_URL); } catch { return null; }
    const samePooler = /^aws-\d+-us-east-1\.pooler\.supabase\.com$/u.test(url.hostname)
        && url.username.endsWith('.' + TEST_BACKEND) && ['5432', '6543'].includes(url.port || '5432');
    const direct = url.hostname === `db.${TEST_BACKEND}.supabase.co` && (url.port || '5432') === '5432';
    if (url.protocol !== 'postgresql:' || url.pathname !== '/postgres' || url.search || url.hash
        || !url.username || !url.password || (!samePooler && !direct)) return null;
    const role = url.username.split('.')[0];
    if (['postgres', 'service_role', 'supabase_admin', 'authenticator'].includes(role)) return null;
    return { url, ids: new Set(ids) };
}

export function getChroniclesPreview() {
    if (runtime !== undefined) return runtime;
    const config = resolveChroniclesPreview(process.env);
    if (!config) return (runtime = null);
    const pool = new pg.Pool({
        connectionString: config.url.toString(),
        ssl: { rejectUnauthorized: true, ...(process.env.CAISSA_CHRONICLES_DATABASE_CA
            ? { ca: process.env.CAISSA_CHRONICLES_DATABASE_CA } : {}) },
        connectionTimeoutMillis: 2000,
        statement_timeout: 3000,
        max: 2
    });
    pool.on('error', () => console.warn('chronicles_preview_idle_connection_error'));
    const publish = createChroniclesPublisher({
        transaction: createPostgresChroniclesTransaction(pool),
        readCanonical: readCanonicalTournament
    });
    const reader = createPostgresChroniclesReader({
        query: pool.query.bind(pool),
        authenticate: authenticateBrowserRequest,
        allowedTournamentIds: config.ids,
        mayShowTournament: async () => true,
        dailyPlayable: true
    });
    runtime = {
        reader,
        async captureDaily(daily) {
            const event = daily?.current;
            if (event?.status !== 'completed' || !event.myState || !config.ids.has(event.id)) return;
            try {
                const result = await publish(event.id);
                if (!['published', 'unchanged'].includes(result.status)) {
                    console.warn('chronicles_preview_capture_' + result.status);
                }
            } catch {
                // A Chronicle failure must leave the already committed game result usable.
                console.warn('chronicles_preview_capture_failed');
            }
        }
    };
    return runtime;
}

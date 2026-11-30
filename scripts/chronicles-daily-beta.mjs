import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startChroniclesLocal } from './chronicles-local.mjs';
import onlineHandler from '../api/online.js';
import { createOnlineService } from '../api/_lib/online-service.js';
import { createPublicIdentityStore, validateNicknameRequest } from '../api/_lib/public-identity.js';
import { createPostgresChroniclesReader } from '../api/_lib/chronicles-postgres-read.js';
import { sendChronicles } from '../api/_lib/chronicles-read.js';

const database = 'caissa_chronicles_lab_001';
const sqlPort = 45437;
const bearer = 'chronicles-loopback-session';
const allowedCommands = new Set(['presence.join', 'daily.join', 'daily.withdraw', 'daily.sync',
    'game.move', 'game.resign', 'game.sync']);
const sqlName = /^[a-z_][a-z0-9_]*$/u;

function postgrestForLab(query) {
    return {
        async rpc(name, args) {
            const entries = Object.entries(args);
            if (!/^caissa_(online|public_identity)_/u.test(name) || !sqlName.test(name)
                || entries.some(([key]) => !/^p_/u.test(key) || !sqlName.test(key))) {
                throw new Error('Unexpected Online RPC');
            }
            try {
                const binds = entries.map(([key], i) => key + ' => $' + (i + 1)).join(', ');
                const { rows: [row] } = await query('select public.' + name + '(' + binds + ') as data',
                    entries.map(([, value]) => value));
                return { data: row.data, error: null };
            } catch (error) {
                console.warn('Local Daily RPC', name, error.message);
                return { data: null, error };
            }
        },
        from(table) {
            if (!['caissa_online_games', 'caissa_online_game_events'].includes(table)) throw new Error('Unexpected lab relation');
            const filters = [];
            const builder = {
                select(columns) {
                    if (!['*', 'event_id,event_type'].includes(columns)) throw new Error('Unexpected lab projection');
                    return builder;
                },
                eq(key, value) {
                    if (!['id', 'game_id', 'event_id'].includes(key)) throw new Error('Unexpected lab filter');
                    filters.push([key, value]);
                    return builder;
                },
                async maybeSingle() {
                    try {
                        const conditions = filters.map(([key], i) => key + ' = $' + (i + 1)).join(' and ');
                        const { rows } = await query('select to_jsonb(r) as data from public.' + table + ' r where ' + conditions + ' limit 2',
                            filters.map(([, value]) => value));
                        return rows.length > 1 ? { data: null, error: new Error('Multiple matching records') }
                            : { data: rows[0]?.data ?? null, error: null };
                    } catch (error) {
                        return { data: null, error };
                    }
                }
            };
            return builder;
        }
    };
}

export async function connectDailyLab({ labPath = process.env.CAISSA_CHRONICLES_LAB_PATH,
    driverPath = process.env.CAISSA_CHRONICLES_PG_DEPS } = {}) {
    if (!labPath || !driverPath) throw new Error('Local lab and pg driver paths are required');
    const { Pool } = createRequire(resolve(driverPath, 'package.json'))('pg');
    const pool = new Pool({ host: '127.0.0.1', port: sqlPort, database, user: 'chronicles_lab',
        password: (await readFile(resolve(labPath, 'local-password'), 'utf8')).trim(), ssl: false });
    try {
        const { rows: [server] } = await pool.query(`
            select host(inet_server_addr()) as host, inet_server_port() as port,
                current_database() as db, system_identifier::text as system,
                current_setting('listen_addresses') as listen from pg_control_system()`);
        if (server.host !== '127.0.0.1' || server.port !== sqlPort || server.db !== database
            || server.system !== '7712559543163427012' || server.listen !== '127.0.0.1') {
            throw new Error('Unexpected PostgreSQL cluster');
        }
        return pool;
    } catch (error) {
        await pool.end();
        throw error;
    }
}

const participantIds = run => Object.fromEntries(['a', 'b', 'c', 'd']
    .map(slot => [slot, 'chronicles_daily_beta_' + run + '_' + slot]));

async function resumeTournament(query, run) {
    const { rows: [tournament] } = await query(`
        select id, min_players, capacity, status
        from public.caissa_online_tournaments where creation_event_id=$1 and play_category='daily'`,
    ['chronicles-daily-beta:' + run]);
    if (!tournament) throw new Error('Existing Daily tournament required for resume');
    return { tournament, ids: participantIds(run) };
}

async function seedTournament(query, service, identityStore, run) {
    const ids = participantIds(run);
    for (const [slot, id] of Object.entries(ids)) {
        await query("insert into public.users(clerk_id,email,role) values($1,null,'user') on conflict(clerk_id) do nothing", [id]);
        const identity = await service.resolvePublicIdentity(id);
        const nickname = 'Daily Beta ' + slot.toUpperCase();
        if (run === 'human' && identity.displayName !== nickname) {
            await identityStore.update(id, validateNicknameRequest(nickname), identity.version);
        }
        await service.heartbeat(id, 'Daily Player ' + slot.toUpperCase());
    }
    const eventId = 'chronicles-daily-beta:' + run;
    const lookup = async () => (await query(`
        select id, min_players, capacity, status from public.caissa_online_tournaments where creation_event_id=$1`, [eventId])).rows[0];
    let tournament = await lookup();
    if (!tournament) {
        await service.createDaily({
            clerkId: ids.a, eventId, name: run === 'human' ? 'Daily Beta — Human QA' : 'Daily Beta — automated rehearsal',
            description: 'Loopback Tournament Chronicles beta with synthetic identities.',
            startsAt: new Date(Date.now() + 7 * 86400000).toISOString(),
            daysPerMove: 1, groupSize: 4, qualifiersPerGroup: 1, capacity: 4, rated: false
        });
        tournament = await lookup();
    }
    if (!tournament || tournament.min_players !== 4) throw new Error('Unexpected Daily participation minimum');
    if (tournament.status === 'registration_open') {
        for (const slot of ['c', 'd']) await service.joinDaily({
            clerkId: ids[slot], tournamentId: tournament.id, eventId: 'chronicles-beta-aux:' + run + ':' + slot
        });
    }
    return { tournament, ids };
}

function readCookie(req) {
    return (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('chronicles_daily_session='))?.slice('chronicles_daily_session='.length);
}

function json(res, status, data) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
}

async function readBody(req) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 32768) throw new Error('Request too large');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const clientAuth = `
(() => {
    async function refresh() {
        const session = await fetch('/__daily/session', { cache: 'no-store' }).then(r => r.json());
        return { isLoaded: true, isSignedIn: Boolean(session.userId), status: session.userId ? 'signed-in' : 'anonymous',
            userId: session.userId, fullName: session.name };
    }
    const ready = refresh();
    window.CAISSA_AUTH = { whenReady: () => ready, getToken: async () => (await ready).isSignedIn ? '${bearer}' : null };
    window.CAISSA_DAILY_BETA = { async start(tournamentId) {
        const response = await fetch('/__daily/start', { method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ tournamentId }) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
    } };
})();`;

const banner = '<aside style="background:#203428;color:#fff;padding:.7rem;font:1rem system-ui">Local Daily beta · simulated sessions · '
    + '<a style="color:inherit" href="/__daily/session/a">Player A</a> · '
    + '<a style="color:inherit" href="/__daily/session/b">Player B</a> · '
    + '<a style="color:inherit" href="/__daily/logout">Sign out</a> · '
    + '<a style="color:inherit" href="/tournaments/daily">Daily Hub</a></aside>';

export async function startChroniclesDailyBeta({ port = 4384, run = 'human', resume = false } = {}) {
    if (!/^(human|test_[a-f0-9]{12})$/u.test(run)) throw new Error('Invalid lab run');
    const pool = await connectDailyLab();
    try {
        const query = pool.query.bind(pool);
        const db = postgrestForLab(query);
        const service = createOnlineService({ db });
        const { tournament, ids } = resume
            ? await resumeTournament(query, run)
            : await seedTournament(query, service, createPublicIdentityStore({ db }), run);
        const env = { CAISSA_ONLINE_ROLLOUT: 'preview', CAISSA_ONLINE_TOURNAMENTS: '1', CAISSA_ONLINE_DAILY: '1' };
        const sessions = new Map();
        const authorize = async req => {
            const slot = sessions.get(readCookie(req));
            return slot ? { authenticated: true, userId: ids[slot] } : { authenticated: false, status: 401, error: 'Lab session required' };
        };
        const reader = createPostgresChroniclesReader({
            query, authenticate: authorize, mayShowTournament: async row => row.tournamentId === tournament.id
        });
        const server = await startChroniclesLocal({
            port, fixtures: false, localControls: true,
            transformDocument(mapped, html) {
                if (!['online.html', 'tournament-chronicles.html'].includes(mapped)) return html;
                const withAuth = html.replace(/\s*<script src="\/js\/(auth-config|caissa-auth)\.js" defer><\/script>/gu, '')
                    .replace('</head>', '<script src="/__daily/auth.js" defer></script></head>');
                return withAuth.replace(/<body[^>]*>/u, opening => opening + banner);
            },
            async handleRequest(req, res, url) {
                const path = url.pathname;
                const origin = 'http://' + req.headers.host;
                if (req.method === 'POST' && req.headers.origin !== origin) {
                    json(res, 403, { code: 'LAB_ORIGIN_REQUIRED', error: 'Use the local beta page.' }); return true;
                }
                if (req.method === 'GET' && (path === '/__daily/session/a' || path === '/__daily/session/b' || path === '/__daily/logout')) {
                    const key = randomUUID();
                    const slot = path.split('/').at(-1);
                    sessions.delete(readCookie(req));
                    if (slot !== 'logout') sessions.set(key, slot);
                    res.writeHead(303, { Location: '/tournaments/daily',
                        'Set-Cookie': 'chronicles_daily_session=' + (slot === 'logout' ? '; Max-Age=0' : key)
                            + '; Path=/; HttpOnly; SameSite=Strict' }).end();
                    return true;
                }
                if (req.method === 'GET' && path === '/__daily/session') {
                    const slot = sessions.get(readCookie(req));
                    json(res, 200, { userId: ids[slot] || null, name: slot ? 'Daily Player ' + slot.toUpperCase() : null });
                    return true;
                }
                if (req.method === 'GET' && path === '/__daily/auth.js') {
                    res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(clientAuth); return true;
                }
                if (path === '/__daily/start' && req.method === 'POST') {
                    const slot = sessions.get(readCookie(req));
                    const data = await readBody(req);
                    if (slot !== 'a' || data.tournamentId !== tournament.id) {
                        json(res, 403, { error: 'Only test player A can start this lab tournament.' }); return true;
                    }
                    const client = await pool.connect();
                    try {
                        await client.query('begin');
                        const { rows } = await client.query(`
                            update public.caissa_online_tournaments t
                            set starts_at=clock_timestamp(), registration_closes_at=clock_timestamp()
                            where t.id=$1 and t.status='registration_open' and t.play_category='daily'
                              and (select count(*) from public.caissa_online_tournament_participants p
                                where p.tournament_id=t.id and p.state<>'withdrawn')>=t.min_players returning t.id`, [tournament.id]);
                        if (!rows.length) {
                            await client.query('rollback');
                            json(res, 409, { error: 'Both players must join before starting. Two auxiliary accounts are already enrolled.' });
                            return true;
                        }
                        await client.query('select caissa_online_private.daily_process(clock_timestamp(),100)');
                        const { rows: [now] } = await client.query('select status from public.caissa_online_tournaments where id=$1', [tournament.id]);
                        if (now.status !== 'active') throw new Error('Canonical start did not activate the tournament');
                        await client.query('commit');
                        json(res, 200, { started: true });
                    } catch (error) {
                        await client.query('rollback');
                        console.error(error.message);
                        json(res, 500, { error: 'The canonical start failed.' });
                    } finally { client.release(); }
                    return true;
                }
                if (path === '/api/tournament-chronicles') {
                    const response = await reader(req, url);
                    if (url.searchParams.get('view') === 'daily' && response.status === 200) {
                        const slot = sessions.get(readCookie(req));
                        response.data.events = response.data.events.map(row => ({ ...row, playable: true, canStart: slot === 'a' }));
                    }
                    sendChronicles(res, response); return true;
                }
                if (path === '/api/online') {
                    req.query = Object.fromEntries(url.searchParams);
                    if (req.method === 'POST') {
                        req.body = await readBody(req);
                        if (!allowedCommands.has(req.body.eventType)
                            || (req.body.eventType.startsWith('daily.') && req.body.payload?.tournamentId !== tournament.id)) {
                            json(res, 403, { code: 'LAB_DAILY_ONLY' }); return true;
                        }
                        const gameId = req.body.gameId || (req.body.eventType === 'daily.sync' ? req.body.payload?.gameId : null);
                        if (gameId) {
                            const { rows } = await query(`
                                select id from public.caissa_online_games where id::text=$1 and tournament_id=$2 and play_category='daily'`,
                            [gameId, tournament.id]);
                            if (!rows.length) { json(res, 403, { code: 'LAB_DAILY_ONLY' }); return true; }
                        }
                    }
                    res.status = code => { res.statusCode = code; return res; };
                    res.json = data => json(res, res.statusCode, data);
                    await onlineHandler(req, res, { env, service,
                        authenticate: async request => request.headers.authorization === 'Bearer ' + bearer
                            ? authorize(request) : { authenticated: false, status: 401, error: 'Lab session required' },
                        broadcastGameChange: async () => null, broadcastTournamentChange: async () => null });
                    return true;
                }
                return false;
            }
        });
        process.env.CAISSA_BROWSER_ORIGINS = 'http://127.0.0.1:' + server.address().port;
        return { server, pool, tournament, ids };
    } catch (error) {
        await pool.end();
        throw error;
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { server, tournament } = await startChroniclesDailyBeta({ resume: process.argv.includes('--resume') });
    console.log('Chronicles Daily beta: http://127.0.0.1:' + server.address().port + '/tournaments/daily · ' + tournament.id);
}

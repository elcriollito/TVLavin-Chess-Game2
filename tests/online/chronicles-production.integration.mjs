import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { createAuthenticateRequest } from '../../api/_lib/auth.js';
import { createChroniclesProductionRuntime } from '../../api/_lib/chronicles-production.js';
import { createChroniclesHandler } from '../../api/_lib/chronicles-read.js';
import { startChroniclesLocal } from '../../scripts/chronicles-local.mjs';

const ROLE = 'caissa_chronicles_s003_production';
const endpoint = process.env.CAISSA_CHRONICLES_LAB_URL;
const uri = new URL(endpoint || 'postgresql://invalid.invalid');
if (process.env.CAISSA_CHRONICLES_LAB_EXECUTE !== '1' || uri.protocol !== 'postgresql:'
    || uri.hostname !== '127.0.0.1' || !/^\/caissa_chronicles_lab_prod_[a-z0-9_]+$/u.test(uri.pathname)) {
    throw Error('Use a dedicated loopback caissa_chronicles_lab_prod_* database.');
}

const admin = new Pool({ connectionString: endpoint });
const connectAsRole = new URL(endpoint);
connectAsRole.username = ROLE;
connectAsRole.password = '';
let pool, server, browser;
try {
    const { rows: [destination] } = await admin.query('select current_database() as db, host(inet_server_addr()) as host');
    assert.deepEqual(destination, { db: uri.pathname.slice(1), host: '127.0.0.1' });
    const q = (sql, params) => admin.query(sql, params);
    const { rows: [account] } = await q('select rolcanlogin from pg_roles where rolname = $1', [ROLE]);
    assert.deepEqual(account, { rolcanlogin: false });
    await q('alter role ' + ROLE + ' login');
    pool = new Pool({ connectionString: connectAsRole.toString() });
    const { rows: [permissions] } = await pool.query(`
        select current_user as login, r.rolinherit, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolbypassrls, r.rolreplication,
            (select count(*)::int from pg_auth_members where member = r.oid) as memberships,
            has_column_privilege(current_user,'public.users','email','select') as email,
            has_any_column_privilege(current_user,'public.caissa_online_games','insert,update') as game_write,
            has_any_column_privilege(current_user,'public.caissa_online_tournament_participants','insert,update') as score_write,
            has_any_column_privilege(current_user,'caissa_online_private.chronicles_revision','update') as revision_update,
            has_column_privilege(current_user,'caissa_online_private.chronicles_current','revision','update') as pointer_write,
            has_any_column_privilege('anon','caissa_online_private.chronicles_revision','select') as anon_snapshot,
            has_any_column_privilege('authenticated','caissa_online_private.chronicles_revision','select') as browser_snapshot,
            has_function_privilege(current_user,'public.caissa_online_daily_finish_game(text,uuid,text,text)','execute') as can_finish
        from pg_roles r where r.rolname = current_user`);
    assert.deepEqual(permissions, { login: ROLE, rolinherit: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false,
        rolbypassrls: false, rolreplication: false, memberships: 0, email: false, game_write: false, score_write: false,
        revision_update: false, pointer_write: true, anon_snapshot: false, browser_snapshot: false, can_finish: false });
    await assert.rejects(pool.query('select email from public.users'), { code: '42501' });
    await assert.rejects(pool.query('update public.caissa_online_games set result = null where false'), { code: '42501' });
    const older = (await q("select id from public.caissa_online_tournaments where status='completed' limit 1")).rows[0].id;
    assert.equal((await q('select count(*)::int as n from caissa_online_private.chronicles_pending')).rows[0].n, 0);

    // The lab has no pg_net or Vault. These stand-ins verify dispatch inputs
    // while the real scheduler and the real SQL close functions run unchanged.
    await q(`
        create schema net;
        create schema vault;
        create table vault.decrypted_secrets(name text, decrypted_secret text);
        insert into vault.decrypted_secrets values ('caissa_chronicles_s003_scheduler_token', repeat('x', 43));
        create table net.lab_wake(valid boolean);
        create function net.http_post(url text, headers jsonb, timeout_milliseconds integer)
        returns bigint language sql as $$
            insert into net.lab_wake values (
                url = 'https://www.caissa-chess.org/api/cron/chronicles-s003'
                and headers->>'Authorization' = 'Bearer ' || repeat('x',43) and timeout_milliseconds = 25000
            ) returning 1::bigint
        $$;`);
    await q('insert into caissa_online_private.chronicles_release_control(enabled_from) values (clock_timestamp())');
    await assert.rejects(pool.query(`
        insert into caissa_online_private.chronicles_revision(
            tournament_id,revision,digest,completed_at,captured_at,snapshot
        ) values($1,1,repeat('a',64),now(),now(),
            jsonb_build_object('tournamentId',$1::uuid::text,'revision',1,'inputDigest',repeat('a',64),'podium',null))`, [older]), { code: '42501' });

    async function startDaily(suffix, visibility, owner) {
        const marker = 'chronicles-prod-lab:' + suffix;
        await q(`select public.caissa_online_daily_create(
            $3,$1,$2,'Chronicles production parity',
            clock_timestamp()+interval '2 minutes',1,4,1,4,false)`, [marker, 'Chronicles ' + suffix, owner]);
        const { rows: [event] } = await q('select id from public.caissa_online_tournaments where creation_event_id=$1', [marker]);
        for (let player = 1; player <= 4; player++) await q('select public.caissa_online_daily_join($1,$2,$3)',
            ['chronicles_test_' + player, event.id, marker + ':join:' + player]);
        await q(`update public.caissa_online_tournaments
            set visibility=$2, configuration=configuration || jsonb_build_object('publicDirectory',$2::text='public'),
                starts_at=clock_timestamp()+interval '200 ms',
                registration_closes_at=clock_timestamp()+interval '200 ms'
            where id=$1`, [event.id, visibility]);
        await wait(250);
        await q('select caissa_online_private.chronicles_tick_and_dispatch()');
        const { rows: games } = await q(`select id,black_clerk_id from public.caissa_online_games
            where tournament_id=$1 and status='active' order by id`, [event.id]);
        assert.equal(games.length, 12);
        return { id: event.id, games };
    }

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const issuer = 'https://clerk.caissa-chess.org';
    const party = 'https://www.caissa-chess.org';
    const authenticate = createAuthenticateRequest({ allowSessionCookie: true, env: {
        CLERK_JWT_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
        CAISSA_CLERK_ISSUER: issuer, CAISSA_CLERK_AUTHORITY: 'production'
    } });
    const tokenFor = (subject, azp = party) => {
        const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
        const now = Math.floor(Date.now() / 1000);
        const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ sub: subject, iss: issuer, azp, iat: now - 1, exp: now + 180 });
        return unsigned + '.' + sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url');
    };
    const runtime = createChroniclesProductionRuntime({ pool, authenticate, dailyPlayable: true });
    const publicEvent = await startDaily('Public QA', 'public', 'chronicles_test_7');
    for (const game of publicEvent.games) await q(
        'select public.caissa_online_daily_finish_game($1,$2,$3,$4)',
        [game.black_clerk_id, game.id, 'chronicles-prod-lab:resign:' + game.id, 'resignation']
    );
    const privateEvent = await startDaily('Private QA', 'private', 'chronicles_test_6');
    const unfinished = (await q(`select count(*)::int as n from public.caissa_online_games
        where tournament_id=$1 and status='active'`, [privateEvent.id])).rows[0].n;
    assert.equal(unfinished, 12);
    await q(`update public.caissa_online_games set move_deadline_at=clock_timestamp()-interval '1 second'
        where tournament_id=$1 and status='active'`, [privateEvent.id]);
    await q('select caissa_online_private.chronicles_tick_and_dispatch()');
    const { rows: queued } = await q('select tournament_id from caissa_online_private.chronicles_pending order by tournament_id');
    assert.deepEqual(queued.map(row => row.tournament_id), [publicEvent.id, privateEvent.id].sort());
    assert.ok((await q('select valid from net.lab_wake')).rows.every(row => row.valid));
    assert.ok((await q('select count(*)::int as n from net.lab_wake')).rows[0].n > 0);

    const scores = async () => (await q(`select t.id,t.version,p.user_id,p.score,p.rank,p.games_played,p.wins,p.draws,p.losses
        from public.caissa_online_tournaments t join public.caissa_online_tournament_participants p on p.tournament_id=t.id
        where t.id=any($1::uuid[]) and t.status='completed' order by t.id,p.user_id`, [[publicEvent.id, privateEvent.id]])).rows;
    const canonical = await scores();
    assert.equal(canonical.length, 8);
    assert.equal((await q(`select count(*)::int as n from public.caissa_online_games
        where tournament_id=$1 and termination='timeout' and status='completed'`, [privateEvent.id])).rows[0].n, 12);

    const unavailable = createChroniclesProductionRuntime({ pool: {
        query: pool.query.bind(pool), async connect() { throw Error('simulated database interruption'); }
    }, authenticate, dailyPlayable: true });
    assert.deepEqual(await unavailable.drain(), { published: 0, unchanged: 0, deferred: 2 });
    assert.deepEqual(await runtime.drain(), { published: 0, unchanged: 0, deferred: 0 });
    assert.deepEqual(await scores(), canonical);
    await q('update caissa_online_private.chronicles_pending set next_attempt_at=clock_timestamp() where published_revision is null');

    const lostAck = createChroniclesProductionRuntime({ pool: {
        async query(sql, params) {
            if (sql.includes('set published_revision')) throw Error('simulated lost acknowledgement after commit');
            return pool.query(sql, params);
        }, connect: pool.connect.bind(pool)
    }, authenticate, dailyPlayable: true });
    await assert.rejects(lostAck.drain(), /lost acknowledgement/u);
    assert.deepEqual(await runtime.drain(), { published: 1, unchanged: 1, deferred: 0 });
    assert.deepEqual(await runtime.drain(), { published: 0, unchanged: 0, deferred: 0 });
    await q('select caissa_online_private.chronicles_tick_and_dispatch()');
    assert.deepEqual(await scores(), canonical);
    const { rows: revisions } = await q('select tournament_id,revision,snapshot from caissa_online_private.chronicles_revision');
    assert.deepEqual(revisions.map(row => row.tournament_id).sort(), [publicEvent.id, privateEvent.id].sort());
    assert.ok(revisions.every(row => row.revision === 1 && row.snapshot.podium === null));
    console.log('PostgreSQL role boundaries, normal and timeout completion, dispatch, retry and no rescoring passed.');

    const arenaMarker = 'chronicles-prod-lab:arena';
    await q(`select public.caissa_online_arena_create('chronicles_test_5',$1,'Chronicles Arena QA',
        clock_timestamp()+interval '2 minutes',60,'blitz',300000,0,16,true,false)`, [arenaMarker]);
    const { rows: [arena] } = await q('select id from public.caissa_online_tournaments where creation_event_id=$1', [arenaMarker]);
    for (let player = 1; player <= 4; player++) await q('select public.caissa_online_arena_join($1,$2,$3)',
        ['chronicles_test_' + player, arena.id, arenaMarker + ':join:' + player]);
    for (let player = 1; player <= 4; player++) await q('select public.caissa_online_heartbeat($1,$2)',
        ['chronicles_test_' + player, 'Chronicles QA ' + player]);
    await q(`update public.caissa_online_tournaments set starts_at=clock_timestamp()+interval '200 ms',
        ends_at=clock_timestamp()+interval '1 hour', registration_closes_at=clock_timestamp()+interval '1 hour'
        where id=$1`, [arena.id]);
    await wait(250);
    await q("select public.caissa_online_arena_sync('chronicles_test_1',$1)", [arena.id]);
    const { rows: arenaGames } = await q(`select id,black_clerk_id from public.caissa_online_games
        where tournament_id=$1 and status='active' order by id`, [arena.id]);
    assert.ok(arenaGames.length > 0);
    await q("update public.caissa_online_tournaments set ends_at=clock_timestamp()-interval '1 ms' where id=$1", [arena.id]);
    for (const game of arenaGames) await q('select public.caissa_online_finish_game($1,$2,$3,$4)',
        [game.black_clerk_id, game.id, arenaMarker + ':resign:' + game.id, 'resignation']);
    assert.deepEqual(await runtime.drain(), { published: 1, unchanged: 0, deferred: 0 });
    assert.deepEqual((await q(`select status,published_revision from public.caissa_online_tournaments t
        join caissa_online_private.chronicles_pending p on p.tournament_id=t.id where t.id=$1`, [arena.id])).rows,
    [{ status: 'completed', published_revision: 1 }]);
    console.log('Canonical Arena close queued and published revision 1.');

    const api = createChroniclesHandler({ reader: runtime.reader });
    server = await startChroniclesLocal({ port: 0, fixtures: false, handleRequest: async (req,res,url) => {
        if (url.pathname !== '/api/tournament-chronicles') return false;
        await api(req, res);
        return true;
    } });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const member = tokenFor('chronicles_test_1');
    const other = tokenFor('chronicles_test_8');
    const request = async (view, bearer, params = {}) => {
        const response = await fetch(origin + '/api/tournament-chronicles?' + new URLSearchParams({ view, ...params }),
            { headers: bearer ? { Authorization: 'Bearer ' + bearer } : {} });
        return { status: response.status, data: await response.json() };
    };
    for (const token of [null, member, other]) {
        const archive = await request('archive', token);
        assert.equal(archive.status, 200);
        assert.ok(archive.data.events.some(event => event.tournamentId === publicEvent.id));
        assert.ok(!archive.data.events.some(event => event.tournamentId === privateEvent.id));
        const daily = await request('daily', token);
        assert.equal(daily.status, 200);
        assert.ok(daily.data.events.some(event => event.tournamentId === publicEvent.id));
        assert.equal(daily.data.events.some(event => event.tournamentId === privateEvent.id), token === member);
        assert.equal((await request('detail', token, { id: publicEvent.id })).data.revision, 1);
        assert.equal((await request('detail', token, { id: privateEvent.id })).status, token === member ? 200 : 404);
    }
    assert.equal((await request('personal', null)).status, 401);
    assert.equal((await request('detail', member, { id: 'not-a-uuid' })).status, 404);
    assert.deepEqual((await request('personal', other, { subject: 'chronicles_test_1' })).data.events, []);
    const myHistory = await request('personal', member);
    assert.equal(myHistory.status, 200);
    assert.deepEqual(myHistory.data.events.map(event => event.tournamentId).sort(), [publicEvent.id, privateEvent.id, arena.id].sort());
    assert.equal((await request('detail', tokenFor('chronicles_test_1', 'https://other.invalid'), { id: privateEvent.id })).status, 404);
    console.log('HTTP visitor, participant and other-account matrix passed on Archive, Detail, Daily Hub and My Tournaments.');

    const deps = process.env.CAISSA_LOCAL_TEST_DEPS;
    const require = deps ? createRequire(resolve(deps, 'package.json')) : createRequire(import.meta.url);
    const { chromium, expect } = require('@playwright/test');
    browser = await chromium.launch();
    for (const [label, token] of [['visitor', null], ['participant', member], ['other account', other]]) {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
        await context.addInitScript(() => localStorage.setItem('caissa_onboarding_completed', 'true'));
        if (token) await context.addCookies([{ name: '__session', value: token, url: origin, httpOnly: true }]);
        const page = await context.newPage();
        const visit = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
        await visit('/tournaments/history');
        await expect(page.getByRole('link', { name: 'Chronicles Public QA', exact: true })).toBeVisible({ timeout: 15000 });
        await expect(page.getByRole('link', { name: 'Chronicles Private QA', exact: true })).toHaveCount(0);
        await visit('/tournaments/' + privateEvent.id);
        if (token === member) await expect(page.getByRole('heading', { name: 'Chronicles Private QA' })).toBeVisible({ timeout: 15000 });
        else await expect(page.getByText('This tournament is unavailable.', { exact: true })).toBeVisible({ timeout: 15000 });
        await visit('/tournaments/daily');
        await expect(page.getByRole('link', { name: 'Chronicles Public QA', exact: true })).toBeVisible({ timeout: 15000 });
        await expect(page.getByRole('link', { name: 'Chronicles Private QA', exact: true })).toHaveCount(token === member ? 1 : 0);
        await visit('/history?view=tournaments');
        await page.getByRole('button', { name: 'My Tournaments', exact: true }).click();
        const history = page.locator('#chronicles-personal');
        if (token === member) await expect(history.getByRole('link', { name: 'Chronicles Private QA', exact: true })).toBeVisible({ timeout: 15000 });
        else await expect(history.getByText(token ? 'No tournament participation is available.' : 'Sign in to see My Tournaments.',
            { exact: true })).toBeVisible({ timeout: 15000 });
        await context.close();
        console.log('Chromium ' + label + ' route matrix passed.');
    }


} finally {
    await browser?.close();
    if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
    if (pool) {
        await pool.end();
        await admin.query('alter role ' + ROLE + ' nologin');
    }
    await admin.end();
}

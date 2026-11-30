import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleFinalTournamentResult } from '../api/_lib/online-tournament-chronicles.js';
import { createChroniclesReader, sendChronicles } from '../api/_lib/chronicles-read.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const readFixture = async name => JSON.parse(await readFile(new URL(
    '../tests/fixtures/tournament-chronicles/' + name + '.json', import.meta.url), 'utf8'));
const account = { ada: 'user-a', bela: 'user-b' };
const names = new Map([['user-a', 'Ada Knight'], ['user-b', 'Bela Rook'], ['user-c', 'Cleo Pawn'], ['user-d', 'Dara Bishop']]);
const controlPaths = new Set(['/__chronicles/session/ada', '/__chronicles/session/bela', '/__chronicles/session/anonymous', '/__chronicles/permissions']);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2' };
const legacyAssets = new Set([
    '/styles.css', '/caissa-library.css', '/position-forge.css', '/query-engine.css',
    '/app.js', '/caissa-library.js', '/caissa-library-db.js', '/caissa-library-ui.js',
    '/cheater-analyzer.js', '/chesscom-api.js', '/llm-provider.js', '/mentor-ai.js', '/mentor-prompts.js',
    '/polyglot-book.js', '/position-forge.js', '/position-forge-ui.js',
    '/query-engine.js', '/query-engine-ui.js', '/stockfish-worker.js'
]);

function twoRounds(source) {
    source.participants.push({ userId: 'user-d', state: 'playing' });
    source.participants.forEach(row => { row.state = 'playing'; });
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
        for (let leg = 0; leg < 2; leg += 1) source.games.push({
            id: id + '-' + (leg + 1), groupId: id, roundNumber,
            whiteUserId: players[leg], blackUserId: players[1 - leg], status: 'completed',
            result: '1/2-1/2', termination: 'agreement', completedAt, scoredAt: completedAt,
            whitePoints: 1, blackPoints: 1
        });
    };
    group('daily-group-a', 1, 1, ['user-a', 'user-d'], [1, 4]);
    group('daily-group-b', 1, 2, ['user-b', 'user-c'], [2, 3]);
    group('daily-group-final', 2, 1, ['user-a', 'user-b'], [1, 2]);
    return source;
}

async function fixtureStore() {
    const arena = await readFixture('arena-completed');
    const inputs = [arena, twoRounds(await readFixture('daily-completed'))];
    arena.participants.push({
        userId: 'user-withdrawn', rank: 4, score: 0, gamesPlayed: 0, wins: 0, draws: 0, losses: 0,
        joinedAt: arena.tournament.startsAt, state: 'withdrawn'
    });
    const makeArena = (id, name) => {
        const entry = structuredClone(arena);
        Object.assign(entry.tournament, { id, name });
        // These display fixtures belong to a separate test event.
        entry.sourceCompletionRef = 'arena-complete:' + id;
        entry.games.forEach(game => { game.id = id + '-' + game.id; });
        return entry;
    };
    inputs.push(makeArena('sample-podium', 'Medal presentation sample'),
        makeArena('sample-partial', 'Partial podium sample'), makeArena('sample-absent', 'No podium sample'));
    const snapshots = new Map();
    const events = [];
    for (const source of inputs) {
        const result = assembleFinalTournamentResult(source);
        if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
        const snapshot = result.result;
        snapshots.set(snapshot.tournamentId, snapshot);
        events.push({
            tournamentId: snapshot.tournamentId, name: snapshot.name, format: snapshot.format,
            classification: snapshot.identity.classification, status: 'completed', certified: true,
            startsAt: snapshot.startsAt, completedAt: snapshot.completedAt,
            pace: snapshot.format === 'arena' ? 'Blitz' : '3 days per move',
            ...(snapshot.format === 'daily' ? { groupSize: 3, qualifiersPerGroup: 1, daysPerMove: 3 } : {})
        });
    }
    const daily = { format: 'daily', classification: 'community', groupSize: 4, qualifiersPerGroup: 2,
        daysPerMove: 7, pace: '7 days per move', startsAt: '2026-11-25T16:00:00.000Z' };
    events.push(
        { ...daily, tournamentId: 'daily-open', name: 'Correspondence Open', status: 'registration_open', registrationClosesAt: daily.startsAt },
        { ...daily, tournamentId: 'daily-upcoming', name: 'December Correspondence', status: 'scheduled' },
        { ...daily, tournamentId: 'daily-active', name: 'Postal Chess Cup', status: 'active' },
        { ...daily, tournamentId: 'daily-pending', name: 'Correspondence Review', status: 'completed', completedAt: daily.startsAt },
        { ...daily, tournamentId: 'daily-cancelled', name: 'Cancelled Correspondence', status: 'cancelled' }
    );
    for (let number = 1; number <= 8; number++) events.push({
        ...daily, tournamentId: 'archive-page-' + number, name: 'Paging sample ' + number, status: 'completed',
        startsAt: '2026-10-01T12:00:00.000Z', completedAt: '2026-10-20T12:00:00.000Z'
    });
    return { snapshots, events };
}

const cookie = (req, key) => Object.fromEntries((req.headers.cookie || '').split(';').map(part => part.trim().split('=')))[key];
const revoked = req => cookie(req, 'fixture_permissions') === 'revoked';

export async function startChroniclesLocal({ port = 4383, fixtures = true, localControls = fixtures, handleRequest, transformDocument } = {}) {
    const store = fixtures ? await fixtureStore() : { snapshots: new Map(), events: [] };
    const server = http.createServer(async (req, res) => {
        try {
            if (!/^127\.0\.0\.1(?::\d+)?$/u.test(req.headers.host || '')) {
                res.writeHead(403).end();
                return;
            }
            const url = new URL(req.url, 'http://127.0.0.1');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
            res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'");
            if (await handleRequest?.(req, res, url)) return;
            if (localControls && url.pathname === '/__chronicles/controls.js') {
                res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
                    .end(await readFile(new URL('./chronicles-local-controls.js', import.meta.url)));
                return;
            }
            if (fixtures && controlPaths.has(url.pathname)) {
                const user = url.pathname.split('/').at(-1);
                const setting = user === 'permissions' ? 'fixture_permissions=' + (revoked(req) ? 'allowed' : 'revoked') : 'fixture_subject=' + user;
                const source = req.headers.referer ? new URL(req.headers.referer) : null;
                const back = source?.origin === 'http://' + req.headers.host ? source.pathname + source.search : '/history?view=tournaments';
                res.writeHead(303, { 'Set-Cookie': setting + '; Path=/; HttpOnly; SameSite=Strict', Location: back.startsWith('//') ? '/' : back }).end();
                return;
            }
            if (url.pathname === '/api/tournament-chronicles') {
                if (!fixtures) {
                    sendChronicles(res, { status: 503, data: { error: 'Tournament Chronicles data is unavailable in this environment.' } });
                    return;
                }
                const reader = createChroniclesReader({
                    readEvents: async () => store.events,
                    readSnapshot: async id => store.snapshots.get(id),
                    getViewer: async request => {
                        const name = cookie(request, 'fixture_subject');
                        return Object.hasOwn(account, name) ? { participantId: account[name] } : null;
                    },
                    readDailyParticipation: async subject => new Map(subject === 'user-a'
                        ? [['daily-001', 'playing'], ['daily-open', 'registered']] : [['daily-001', 'playing']]),
                    permissions: async () => ({
                        resolveNickname: id => revoked(req) ? null : names.get(id),
                        resolveGameRef: id => id === 'arena-game-1'
                            ? (revoked(req) ? { summary: true } : 'sample-arena-game') : null
                    }),
                    readGame: async id => !revoked(req) && id === 'sample-arena-game'
                        ? { tournamentId: 'arena-001', result: '1-0', termination: 'resignation',
                            notation: '1. e4 e5 2. Nf3 1-0 · synthetic sample' } : null
                });
                const response = await reader(req, url);
                const id = url.searchParams.get('id');
                const count = id === 'sample-podium' ? 3 : id === 'sample-partial' ? 2 : 0;
                const fixturePodium = count && !revoked(req) ? [...names.values()].slice(0, count)
                    .map((displayName, index) => ({ place: index + 1, displayName })) : null;
                sendChronicles(res, { ...response, data: {
                    ...response.data, fixture: true, revoked: revoked(req),
                    ...(count ? { fixturePodium } : {}),
                    ...(id === 'sample-absent' ? { fixturePodiumState: 'absent' } : {})
                } });
                return;
            }
            const cleaned = url.pathname.replace(/\/$/u, '') || '/';
            const mapped = cleaned === '/' || cleaned === '/history' ? 'index.html'
                : ['/online', '/online/tournaments'].includes(cleaned) ? 'online.html'
                : /^\/tournaments\/[a-z0-9-]+$/iu.test(cleaned) ? 'tournament-chronicles.html'
                : legacyAssets.has(cleaned) || /^\/(css|js|assets|img|images|public|engine|data|vendor)\//u.test(cleaned)
                    ? cleaned.slice(1) : '';
            const target = resolve(root, mapped);
            const extension = mapped.split('.').at(-1);
            if (!mapped || !target.startsWith(resolve(root) + sep) || !Object.hasOwn(mime, extension)) {
                res.writeHead(404).end();
                return;
            }
            let bytes = await readFile(target);
            if (extension === 'html' && transformDocument) bytes = transformDocument(mapped, bytes.toString('utf8'));
            if (localControls && ['index.html', 'tournament-chronicles.html'].includes(mapped)) {
                bytes = bytes.toString('utf8').replace('<head>', '<head><script src="/__chronicles/controls.js"></script>');
            }
            res.writeHead(200, { 'Content-Type': mime[extension] + (['html', 'js', 'css', 'json'].includes(extension) ? '; charset=utf-8' : '') }).end(bytes);
        } catch (error) {
            if (res.headersSent) { res.end(); return; }
            res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
        }
    });
    await new Promise((done, fail) => {
        server.once('error', fail);
        server.listen(port, '127.0.0.1', done);
    });
    return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const server = await startChroniclesLocal({ fixtures: !process.argv.includes('--empty') });
    console.log('Chronicles local · http://127.0.0.1:' + server.address().port + '/tournaments/history');
}

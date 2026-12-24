import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';

const tournamentId = '22222222-2222-4222-8222-222222222222';
const gameId = '33333333-3333-4333-8333-333333333333';
const harnesses = new WeakMap();

test.beforeEach(async ({ page }) => {
    const tournament = tournamentFixture();
    const harness = {
        commands: [],
        syncTournament: tournament,
        joinDelayMs: 0,
        joinErrorCode: null,
        state: {
            profile: { display_name: 'Founder A' }, ticket: null, game: null,
            recentGames: [], players: [], challenges: [],
            arena: { tournaments: [directoryTournament(tournament)], current: null }
        }
    };
    harnesses.set(page, harness);
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', {
            configurable: true,
            value: async value => { window.__caissaShared = value; }
        });
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async value => { window.__caissaCopied = value; } }
        });
    });
    await page.route('**/js/caissa-auth.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: `window.CAISSA_AUTH={isLoaded:true,isSignedIn:true,userId:'founder_a',fullName:'Founder A',email:'founder@example.test',getToken:async()=> 'arena-token',whenReady:async()=>window.CAISSA_AUTH};`
    }));
    await page.route('**/api/online**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.searchParams.get('action') === 'config') {
            return route.fulfill({ json: {
                protocolVersion: '1.0.0', rollout: 'preview', enabled: true,
                capabilities: {
                    matchmaking: true, rated: false, tournaments: true, arenaS001: true,
                    tournamentCreation: true, publicTournamentDirectory: false
                }, realtime: null
            } });
        }
        if (request.method() === 'POST') {
            const command = request.postDataJSON();
            harness.commands.push(command);
            if (command.eventType === 'tournament.join' && harness.joinDelayMs) {
                await new Promise(resolve => setTimeout(resolve, harness.joinDelayMs));
            }
            if (command.eventType === 'tournament.join' && harness.joinErrorCode) {
                return route.fulfill({ status: 409, json: { code: harness.joinErrorCode } });
            }
            if (command.eventType === 'tournament.sync') {
                harness.state = {
                    ...harness.state,
                    arena: { tournaments: harness.state.arena.tournaments, current: harness.syncTournament }
                };
            } else if (command.eventType === 'tournament.join') {
                const current = { ...tournamentFixture(), participantCount: 1, myState: 'registered', standings: standingsFixture() };
                harness.state = {
                    ...harness.state,
                    arena: { tournaments: [{ ...directoryTournament(current), joined: true, myState: 'registered' }], current }
                };
            } else if (command.eventType === 'tournament.withdraw') {
                const current = { ...harness.state.arena.current, participantCount: 0, myState: 'withdrawn' };
                harness.state = {
                    ...harness.state,
                    arena: { tournaments: [{ ...directoryTournament(current), joined: false, myState: 'withdrawn' }], current }
                };
            } else if (command.eventType === 'tournament.next') {
                const current = { ...harness.state.arena.current, myState: 'waiting' };
                harness.state = {
                    ...harness.state,
                    arena: { tournaments: [{ ...directoryTournament(current), joined: true, myState: 'waiting' }], current }
                };
            }
        }
        return route.fulfill({ json: {
            protocolVersion: '1.0.0', eventType: 'tournament.snapshot',
            serverTimestamp: new Date().toISOString(), data: { state: harness.state }
        } });
    });
});

test('authorized player joins directly from the visible tournament card', async ({ page }) => {
    await page.goto('/online/tournaments?directory=1');
    await expect(page.locator('#arena-directory')).toBeVisible();
    await expect(page.locator('#tournament-directory-dialog')).toBeVisible();
    await expect(page.locator('.arena-card')).toHaveCount(1);
    await expect(page.locator('.arena-card')).toContainText('CAISSA Arena S001 — Founders Beta');
    await expect(page.locator('.arena-card')).toContainText('3+2 · 15 min · 0/4 players');
    const join = page.getByRole('button', { name: 'Join', exact: true });
    await expect(join).toBeVisible();
    await join.click();
    await expect(page.locator('#tab-tournaments')).toBeVisible();
    await expect(page.locator('#panel-tournaments')).toBeVisible();
    await expect(page.locator('#arena-context-enrollment')).toContainText('1/4 players · Registered');
    await expect(page.locator('#arena-context-withdraw')).toBeVisible();
    await expect(page.locator('#arena-standings-body tr')).toHaveCount(4);
    await expect(page.locator('#arena-standings-body .is-current-player')).toContainText('Founder A');
    await page.reload();
    await page.locator('#tournament-directory-close').click();
    await expect(page.locator('#arena-context-enrollment')).toContainText('1/4 players · Registered');
    await page.locator('#arena-context-withdraw').click();
    await expect(page.locator('#arena-context-enrollment')).toContainText('0/4 players · Withdrawn');
    await page.locator('#arena-context-directory').click();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeEnabled();
    expect(harnesses.get(page).commands.map(command => command.eventType)).toEqual([
        'presence.join', 'tournament.join', 'presence.join', 'tournament.withdraw'
    ]);
});

test('duplicate Join clicks issue one enrollment command and failures remain visible', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.joinDelayMs = 150;
    await page.goto('/online/tournaments?directory=1');
    await page.getByRole('button', { name: 'Join', exact: true }).dblclick();
    await expect(page.locator('#arena-context-enrollment')).toContainText('Registered');
    expect(harness.commands.filter(command => command.eventType === 'tournament.join')).toHaveLength(1);

    harness.state = {
        ...harness.state,
        arena: { tournaments: [directoryTournament(tournamentFixture())], current: null }
    };
    harness.joinDelayMs = 0;
    harness.joinErrorCode = 'ARENA_REGISTRATION_CLOSED';
    await page.reload();
    await page.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(page.locator('#online-toast')).toContainText('Registration has closed.');
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeEnabled();
});

test('full and completed tournaments never expose Join', async ({ page }) => {
    const harness = harnesses.get(page);
    const full = { ...tournamentFixture(), participantCount: 4 };
    harness.state.arena = { tournaments: [directoryTournament(full)], current: null };
    await page.goto('/online/tournaments?directory=1');
    await expect(page.getByRole('button', { name: 'Full', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);

    const completed = { ...tournamentFixture(), status: 'completed', participantCount: 4, organizedByMe: true };
    harness.state.arena = { tournaments: [directoryTournament(completed)], current: null };
    await page.reload();
    await page.getByRole('tab', { name: /My Tournaments/ }).click();
    await expect(page.getByRole('button', { name: 'View Results' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Join', exact: true })).toHaveCount(0);
});

test('Join targets the tournament explicitly opened when background state changes current Arena', async ({ page }) => {
    await page.goto('/online/tournaments?directory=1');
    await page.getByRole('button', { name: 'Details' }).click();
    await expect(page.locator('#arena-detail-name')).toHaveText('CAISSA Arena S001 — Founders Beta');

    const harness = harnesses.get(page);
    const backgroundTournament = {
        ...tournamentFixture(),
        id: '55555555-5555-4555-8555-555555555555',
        name: 'Background Arena',
        myState: 'registered'
    };
    harness.state = {
        ...harness.state,
        arena: {
            tournaments: harness.state.arena.tournaments,
            current: backgroundTournament
        }
    };
    await expect(page.locator('#tab-tournaments')).toBeVisible({ timeout: 5_000 });

    await page.getByRole('button', { name: 'Join tournament' }).click();
    const join = harness.commands.find(command => command.eventType === 'tournament.join');
    expect(join.payload.tournamentId).toBe(tournamentId);
});

test('two simultaneous games render in context and tab navigation preserves the board', async ({ page }) => {
    await page.goto('/online');
    const harness = harnesses.get(page);
    const tournament = {
        ...tournamentFixture(), status: 'active', myState: 'playing',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 14 * 60_000).toISOString(),
        standings: standingsFixture().map((row, index) => ({ ...row, state: 'playing', points: index < 2 ? 2 : 0 })),
        nextPairing: { id: 'pair-a', gameId, state: 'active', color: 'white', opponentClerkId: 'founder_b', opponentDisplayName: 'Founder B', assignedAt: new Date().toISOString() },
        games: [
            tournamentGame(gameId, 'Founder A', 'Founder B', 1),
            tournamentGame('44444444-4444-4444-8444-444444444444', 'Founder C', 'Founder D', 2)
        ]
    };
    const game = activeGame();
    harness.state = {
        ...harness.state, game, recentGames: [game],
        arena: { tournaments: [{ ...directoryTournament(tournament), joined: true, myState: 'playing' }], current: tournament }
    };
    await expect(page.locator('#arena-context')).not.toHaveAttribute('hidden', '', { timeout: 7_000 });
    const board = await page.locator('#online-board .caissa-board').elementHandle();
    const before = await page.locator('#board-shell').boundingBox();
    await page.locator('#tab-tournaments').click();
    await page.locator('#arena-context-tab-games').click();
    await expect(page.locator('#arena-games-list .arena-game-row')).toHaveCount(2);
    await expect(page.locator('#arena-pairing-state')).toContainText('Playing Founder B');
    await page.locator('#tab-games').click();
    await page.locator('#tab-lobby').click();
    await page.locator('#tab-tournaments').click();
    expect(await board.evaluate(node => node === document.querySelector('#online-board .caissa-board'))).toBe(true);
    const after = await page.locator('#board-shell').boundingBox();
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    expect(Math.abs(after.height - before.height)).toBeLessThan(1);
});

test('canonical deep link opens authoritative Info and Share without leaking session data', async ({ page }) => {
    await page.goto(`/online/tournaments?directory=1&tournament=${tournamentId}`);
    await expect(page.locator('#arena-detail')).toBeVisible();
    await expect(page.locator('#arena-detail-name')).toHaveText('CAISSA Arena S001 — Founders Beta');
    await expect(page.locator('#arena-information')).toBeVisible();
    await expect(page.locator('#arena-information-list')).toContainText('Founder A');
    await expect(page.locator('#arena-information-list')).toContainText('Win 2 · Draw 1 · Loss 0');
    if (process.env.CAISSA_CAPTURE_HFX_005 === '1') {
        await page.screenshot({ path: 'artifacts/hfx-005/tournament-information-desktop.png', fullPage: true });
    }
    await page.locator('#arena-detail-share').click();
    const expected = `${new URL(page.url()).origin}/online/tournaments?directory=1&tournament=${tournamentId}`;
    await expect(page.locator('#tournament-share-url')).toHaveValue(expected);
    await expect(page.locator('#tournament-share-url')).not.toHaveValue(/token|session|clerk/iu);
    await page.locator('#tournament-copy-link').click();
    await expect(page.locator('#tournament-share-feedback')).toHaveText('Link copied.');
    expect(await page.evaluate(() => window.__caissaCopied)).toBe(expected);
    await page.locator('#tournament-native-share').click();
    expect(await page.evaluate(() => window.__caissaShared.url)).toBe(expected);
    if (process.env.CAISSA_CAPTURE_HFX_005 === '1') {
        await page.screenshot({ path: 'artifacts/hfx-005/tournament-share-dialog.png', fullPage: true });
        await page.getByRole('button', { name: 'Close share dialog' }).click();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: 'artifacts/hfx-005/tournament-information-mobile.png', fullPage: true });
    }
});

test('invalid deep link fails safely without issuing tournament sync', async ({ page }) => {
    await page.goto('/online/tournaments?directory=1&tournament=not-a-uuid');
    await expect(page.locator('#arena-directory-message')).toContainText('Invalid tournament link');
    expect(harnesses.get(page).commands.some(command => command.eventType === 'tournament.sync')).toBe(false);
});

test('resting survives canonical state and Next Arena Game requests one idempotent transition', async ({ page }) => {
    const harness = harnesses.get(page);
    const resting = {
        ...tournamentFixture(), status: 'active', myState: 'resting', participantCount: 4,
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        standings: standingsFixture().map((row, index) => ({ ...row, state: index === 0 ? 'resting' : 'waiting' }))
    };
    harness.state.arena = { tournaments: [{ ...directoryTournament(resting), joined: true }], current: resting };
    await page.goto('/online');
    await page.locator('#tab-tournaments').click();
    await expect(page.locator('#arena-pairing-state')).toContainText('Break time');
    await page.locator('#arena-context-tab-games').click();
    const next = page.getByRole('button', { name: 'Next Arena Game' });
    if (process.env.CAISSA_CAPTURE_HFX_005 === '1') {
        await page.screenshot({ path: 'artifacts/hfx-005/arena-break-next-game.png', fullPage: true });
    }
    await next.dblclick();
    await expect(page.locator('#arena-pairing-state')).toContainText('Waiting for pairing');
    expect(harness.commands.filter(command => command.eventType === 'tournament.next')).toHaveLength(1);
});

test('strict deadline abort is announced, unscored, read-only and disables Next Arena Game', async ({ page }) => {
    const harness = harnesses.get(page);
    const deadlineGame = {
        ...activeGame(), status: 'aborted', version: 2, result: null,
        termination: 'tournament_deadline', clock_started_at: null,
        completed_at: new Date().toISOString(),
        pgn: '[Event "CAISSA Deadline QA"]\n[Site "CAISSA"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *'
    };
    const tournament = {
        ...tournamentFixture(), status: 'completed', myState: 'registered', participantCount: 4,
        finishingPolicy: 'abort_at_deadline',
        startsAt: new Date(Date.now() - 61 * 60_000).toISOString(),
        endsAt: new Date(Date.now() - 60_000).toISOString(),
        standings: standingsFixture(),
        games: [{ ...tournamentGame(gameId, 'Founder A', 'Founder B', 1),
            status: 'aborted', result: null, termination: 'tournament_deadline' }]
    };
    harness.state = {
        ...harness.state, game: null, recentGames: [deadlineGame],
        arena: { tournaments: [{ ...directoryTournament(tournament), joined: true }], current: tournament }
    };
    await page.goto('/online');
    await page.locator('#tab-games').click();
    await page.getByRole('tab', { name: 'Game History' }).click();
    await page.locator('.game-row').click();
    await expect(page.locator('#result-title')).toHaveText('Arena time expired');
    await expect(page.locator('#result-detail')).toHaveText('Game aborted · No points awarded');
    await expect(page.locator('#room-status')).toContainText('Arena time expired — Game aborted. No points awarded.');
    await expect(page.locator('#rematch-game')).toBeDisabled();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#download-pgn').click();
    const download = await downloadPromise;
    const exportedPgn = await readFile(await download.path(), 'utf8');
    expect(exportedPgn).toContain('[Event "CAISSA Deadline QA"]');
    expect(exportedPgn).toContain('[Site "CAISSA"]');
    expect(exportedPgn).toContain('[Result "*"]');
    expect(exportedPgn).toContain('1. e4 e5 2. Nf3 *');
    expect(exportedPgn).not.toMatch(/\[Result "(?:1-0|0-1|1\/2-1\/2)"\]/u);
    await page.locator('#tab-tournaments').click();
    await page.locator('#arena-context-tab-games').click();
    await expect(page.locator('#arena-games-list')).toContainText('Arena time expired · No points');
    await expect(page.locator('#arena-standings-body')).toContainText('0');
    await expect(page.getByRole('button', { name: 'Next Arena Game' })).toHaveCount(0);
});

test('strict deadline rules and information explain the exact cutoff', async ({ page }) => {
    const harness = harnesses.get(page);
    const strict = { ...tournamentFixture(), finishingPolicy: 'abort_at_deadline' };
    harness.syncTournament = strict;
    harness.state.arena = { tournaments: [directoryTournament(strict)], current: strict };
    await page.goto('/online/tournaments?directory=1');
    await page.getByRole('button', { name: 'Details' }).click();
    await expect(page.locator('#arena-information-list')).toContainText(
        'Unfinished games are aborted at the scheduled ending time; no points or rating changes.'
    );
    await expect(page.locator('#arena-detail-rules')).toContainText(
        'Unfinished games are aborted at the scheduled ending time with no points or rating change.'
    );
});

test('Manage is server-role-derived and exposes Close only for the active organizer', async ({ page }) => {
    const harness = harnesses.get(page);
    const active = {
        ...tournamentFixture(), status: 'active', organizedByMe: true, myState: 'waiting',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 30 * 60_000).toISOString()
    };
    harness.syncTournament = active;
    harness.state.arena = { tournaments: [directoryTournament(active)], current: active };
    await page.goto('/online/tournaments?directory=1');
    await page.getByRole('button', { name: 'Details' }).click();
    await expect(page.locator('#arena-detail-manage-toggle')).toBeVisible();
    await page.locator('#arena-detail-manage-toggle').click();
    await expect(page.locator('#arena-manage-close')).toBeVisible();
    await expect(page.locator('#arena-manage-cancel')).toBeHidden();
    await expect(page.locator('#arena-manage')).toContainText('Emergency Abort remains disabled');
});

test('refresh recovers membership, active game, and countdown from canonical state', async ({ page }) => {
    const harness = harnesses.get(page);
    const tournament = {
        ...tournamentFixture(), status: 'active', myState: 'playing',
        endsAt: new Date(Date.now() + 12 * 60_000).toISOString(), standings: standingsFixture(),
        nextPairing: { id: 'pair-a', gameId, state: 'active', color: 'white', opponentClerkId: 'founder_b', opponentDisplayName: 'Founder B' },
        games: [tournamentGame(gameId, 'Founder A', 'Founder B', 1)]
    };
    harness.state = {
        ...harness.state, game: activeGame(), recentGames: [activeGame()],
        arena: { tournaments: [{ ...directoryTournament(tournament), joined: true, myState: 'playing' }], current: tournament }
    };
    await page.goto('/online');
    await expect(page.locator('#tab-tournaments')).toBeVisible();
    await page.reload();
    await expect(page.locator('#workspace-title')).toContainText('Playing Founder B');
    await page.locator('#tab-tournaments').click();
    await expect(page.locator('#arena-context-countdown strong')).not.toHaveText('—');
    await expect(page.locator('#arena-standings-body .is-current-player')).toContainText('Founder A');
});

test('mobile keeps the board before tournament context and has no serious accessibility findings', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const harness = harnesses.get(page);
    const tournament = { ...tournamentFixture(), myState: 'waiting', standings: standingsFixture() };
    harness.state = {
        ...harness.state,
        arena: { tournaments: [{ ...directoryTournament(tournament), joined: true, myState: 'waiting' }], current: tournament }
    };
    await page.goto('/online');
    await page.locator('#tab-tournaments').click();
    const boardBox = await page.locator('#board-shell').boundingBox();
    const panelBox = await page.locator('.play-workspace').boundingBox();
    expect(panelBox.y).toBeGreaterThan(boardBox.y + boardBox.height);
    await expect(page.locator('#arena-context-countdown')).toBeVisible();
    const results = await new AxeBuilder({ page }).include('#panel-tournaments').analyze();
    expect(results.violations.filter(violation => ['serious', 'critical'].includes(violation.impact))).toEqual([]);
});

function tournamentFixture() {
    const startsAt = new Date(Date.now() + 5 * 60_000).toISOString();
    return {
        id: tournamentId, name: 'CAISSA Arena S001 — Founders Beta', format: 'arena',
        status: 'registration_open', pool: 'blitz', baseMs: 180_000, incrementMs: 2_000,
        rated: false, startsAt, endsAt: new Date(Date.parse(startsAt) + 15 * 60_000).toISOString(),
        registrationOpensAt: new Date(Date.now() - 60_000).toISOString(),
        registrationClosesAt: new Date(Date.parse(startsAt) + 15 * 60_000).toISOString(),
        durationMinutes: 15, lateJoin: true, capacity: 4, minPlayers: 4,
        participantCount: 0, version: 2, scoringContract: 'arena-s001-2-1-0',
        finishingPolicy: 'finish_active_games', myState: null, standings: standingsFixture(),
        games: [], nextPairing: null, source: 'community', organizerDisplayName: 'Founder A',
        timeZone: 'America/New_York', organizedByMe: false
    };
}

function directoryTournament(tournament) {
    const { standings, games, nextPairing, registrationOpensAt, registrationClosesAt, ...directory } = tournament;
    return { ...directory, joined: !!tournament.myState && tournament.myState !== 'withdrawn' };
}

function standingsFixture() {
    return ['Founder A', 'Founder B', 'Founder C', 'Founder D'].map((displayName, index) => ({
        rank: index + 1, userId: `u${index + 1}`, clerkId: `founder_${String.fromCharCode(97 + index)}`,
        displayName, rating: 1500 + (index * 20), gamesPlayed: 0, wins: 0, draws: 0,
        losses: 0, points: 0, state: 'registered', isCurrentPlayer: index === 0
    }));
}

function tournamentGame(id, whiteDisplayName, blackDisplayName, boardNumber) {
    return {
        gameId: id, status: 'active', result: null, whiteUserId: `white-${boardNumber}`,
        blackUserId: `black-${boardNumber}`, whiteClerkId: `founder_${boardNumber * 2 - 1}`,
        blackClerkId: `founder_${boardNumber * 2}`, whiteDisplayName, blackDisplayName,
        boardNumber, pairingState: 'active', createdAt: new Date().toISOString()
    };
}

function activeGame() {
    return {
        id: gameId, tournament_id: tournamentId, status: 'active', version: 1, rated: false,
        pool: 'blitz', base_ms: 180_000, increment_ms: 2_000,
        white_clerk_id: 'founder_a', black_clerk_id: 'founder_b',
        white_display_name: 'Founder A', black_display_name: 'Founder B',
        white_rating_before: 1500, black_rating_before: 1520,
        initial_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: [], ply: 0, turn: 'white', white_time_ms: 180_000, black_time_ms: 180_000,
        clock_started_at: new Date(Date.now() + 3_000).toISOString(), draw_offer_by: null
    };
}

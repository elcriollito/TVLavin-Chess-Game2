import { test, expect } from '@playwright/test';

const dailyId = '66666666-6666-4666-8666-666666666666';
const gameId = '77777777-7777-4777-8777-777777777777';
const weeklyId = '88888888-8888-4888-8888-888888888888';
const harnesses = new WeakMap();

test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-23T17:00:00-05:00'));
    const harness = {
        commands: [],
        beforeConfig: async () => {},
        beforeState: async () => {},
        stateFailure: false,
        capabilities: {
            matchmaking: true, rated: false, tournaments: true, arenaS001: true,
            tournamentCreation: true, dailyTournamentCreation: true, publicTournamentDirectory: false,
            arena100: true, tournamentRated: false, dailyTournaments: true,
            dailyRated: false, weeklyArenas: true
        },
        state: {
            profile: { display_name: 'Daily Player' }, ticket: null, game: null,
            recentGames: [], players: [], challenges: [],
            permissions: { communityTournamentCreator: true, tournamentOrganizer: false },
            arena: { tournaments: [weeklyTournament()], current: null },
            daily: { tournaments: [dailyTournament()], current: null, games: [], game: null, recentGames: [] }
        }
    };
    harnesses.set(page, harness);
    await page.route('**/js/caissa-auth.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: `window.CAISSA_AUTH={isLoaded:true,isSignedIn:true,userId:'daily_player',fullName:'Daily Player',email:'daily@example.test',getToken:async()=> 'daily-token',whenReady:async()=>window.CAISSA_AUTH};`
    }));
    await page.route('**/api/online**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.searchParams.get('action') === 'config') {
            await harness.beforeConfig();
            return route.fulfill({ json: {
                protocolVersion: '1.0.0', rollout: 'preview', enabled: true,
                capabilities: harness.capabilities, realtime: null
            } });
        }
        if (url.searchParams.get('action') === 'state') {
            await harness.beforeState();
            if (harness.stateFailure) return route.fulfill({ status: 503, json: { code: 'ONLINE_SERVICE_UNAVAILABLE' } });
        }
        if (request.method() === 'POST') {
            const command = request.postDataJSON();
            harness.commands.push(command);
            if (command.eventType === 'daily.offer.create') {
                harness.state.daily.offers = [{ id: gameId, mine: true, daysPerMove: command.payload.daysPerMove }];
            } else if (command.eventType === 'daily.offer.cancel') {
                harness.state.daily.offers = [];
            } else if (command.eventType === 'daily.offer.accept') {
                const game = { ...dailyGame(), tournament_id: null };
                harness.state.daily = { ...harness.state.daily, offers: [], game, games: [game] };
            } else if (command.eventType === 'daily.join') {
                const tournament = { ...dailyTournament(), participantCount: 1, myState: 'registered' };
                harness.state = {
                    ...harness.state,
                    daily: {
                        tournaments: [tournament], current: tournament,
                        games: [dailyGame()], game: null, recentGames: []
                    }
                };
            } else if (command.eventType === 'daily.sync' && command.payload.gameId) {
                harness.state = {
                    ...harness.state,
                    daily: { ...harness.state.daily, game: dailyGame() }
                };
            }
        }
        return route.fulfill({ json: {
            protocolVersion: '1.0.0', eventType: 'tournament.snapshot',
            serverTimestamp: new Date().toISOString(), data: { state: harness.state }
        } });
    });
});

test('Daily Games shows one authorized state while loading, restoring and signing out', async ({ page }) => {
    const harness = harnesses.get(page);
    const config = Promise.withResolvers();
    const state = Promise.withResolvers();
    harness.beforeConfig = () => config.promise;
    harness.beforeState = () => state.promise;
    harness.state.daily.games = [dailyGame()];
    const panel = page.locator('#games-panel-daily');
    const notice = panel.getByText('Not enabled', { exact: true });
    const row = panel.getByRole('button', { name: /YOUR MOVE.*Opponent/i });

    await page.goto('/online?games=daily', { waitUntil: 'domcontentloaded' });
    try {
        await expect(panel.getByText('Loading Daily games')).toBeVisible();
        await expect(notice).toBeHidden();
    } finally {
        config.resolve();
    }
    try {
        await expect(page.locator('#games-daily-status')).toHaveText('Available');
        await expect(panel.getByText('Loading Daily games')).toBeVisible();
        await expect(row).toBeHidden();
        await expect(notice).toBeHidden();
    } finally {
        state.resolve();
    }
    await expect(row).toBeVisible();
    await expect(notice).toBeHidden();
    await page.reload();
    await expect(row).toBeVisible();
    await expect(notice).toBeHidden();

    await page.evaluate(() => {
        window.CAISSA_AUTH.isSignedIn = false;
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { isLoaded: true, isSignedIn: false } }));
    });
    await expect(panel.getByText('Sign in to see your Daily games')).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(page.locator('#account-link')).toHaveText('Sign in');
});

test('Daily Games displays the server gate even when a snapshot includes a pairing', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.capabilities.dailyTournaments = false;
    harness.state.daily.games = [dailyGame()];
    await page.goto('/online?games=daily');
    await expect(page.locator('#connection-label')).toHaveText('Connected');
    await expect(page.locator('#games-daily-status')).toHaveText('Disabled');
    await expect(page.locator('#games-panel-daily').getByText('Not enabled', { exact: true })).toBeVisible();
    await expect(page.locator('.daily-game-row')).toHaveCount(0);
});

test('Daily Games distinguishes an empty server result from a failed query and recovers', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.stateFailure = true;
    await page.goto('/online?games=daily');
    const panel = page.locator('#games-panel-daily');
    await expect(panel.getByText('Daily games could not be loaded')).toBeVisible();
    await expect(panel.getByText('No Daily games', { exact: true })).toBeHidden();
    await expect(panel.getByText('Not enabled', { exact: true })).toBeHidden();

    harness.stateFailure = false;
    await expect(panel.getByText('No Daily games', { exact: true })).toBeVisible();
    await expect(panel.getByText('Daily games could not be loaded')).toBeHidden();
});

test('organizer sees the official weekly calendar without public administration controls', async ({ page }, testInfo) => {
    harnesses.get(page).state.permissions.tournamentOrganizer = true;
    await page.goto('/online/tournaments?directory=1');
    await page.locator('#directory-tab-schedule').click();
    await expect(page.locator('#weekly-featured')).toHaveCount(0);
    const saturdayCard = page.locator('#arena-schedule-list .arena-card').filter({ hasText: 'Morning Arena' });
    await expect(saturdayCard).toContainText('Official series · Saturdays of Chess');
    const officialIdentity = page.locator('.tournament-identity--official');
    await expect(officialIdentity).toContainText('OFFICIAL CAISSA');
    await expect(officialIdentity).toHaveAttribute('aria-label', 'OFFICIAL CAISSA');
    await expect(page.locator('#weekly-admin-controls')).toHaveCount(0);
    await expect(page.locator('#arena-manage-series')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Enable series|Pause series|Refresh operations|Skip occurrence|Cancel selected occurrence/u })).toHaveCount(0);
    expect(harnesses.get(page).commands.some(command => command.eventType.startsWith('weekly.'))).toBe(false);
    if (process.env.CAISSA_CAPTURE_HFX_008 === '1') {
        await page.screenshot({ path: testInfo.outputPath('hfx-008-schedule-desktop.png') });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await saturdayCard.evaluate(element => ({
        card: element.scrollWidth - element.clientWidth,
        dialog: element.closest('dialog').scrollWidth - element.closest('dialog').clientWidth
    }));
    expect(overflow.card).toBeLessThanOrEqual(1);
    expect(overflow.dialog).toBeLessThanOrEqual(1);
    await expect(page.locator('#weekly-admin-controls')).toHaveCount(0);
    if (process.env.CAISSA_CAPTURE_HFX_008 === '1') {
        await page.screenshot({ path: testInfo.outputPath('hfx-008-schedule-mobile.png') });
    }
});

test('creation form isolates Arena and Daily fields and submits only the selected contract', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.state.permissions.tournamentOrganizer = true;
    await page.goto('/online/tournaments?directory=1');
    await page.locator('#tournament-directory-create').click();

    await expect(page.locator('#arena-create-control')).toBeVisible();
    await expect(page.locator('#arena-create-duration')).toBeVisible();
    await expect(page.locator('#arena-create-pairing')).toBeVisible();
    await expect(page.locator('#arena-create-late-join')).toBeVisible();
    await expect(page.locator('#daily-create-days')).toHaveCount(0);
    await expect(page.locator('#daily-create-group-size')).toHaveCount(0);
    await expect(page.locator('#daily-create-qualifiers')).toHaveCount(0);
    await expect(page.getByText('Registration deadline', { exact: true })).toHaveCount(0);
    await page.locator('#arena-create-control').selectOption('bullet-2-1');

    await page.locator('#arena-create-type').selectOption('daily');
    await expect(page.locator('#daily-create-description')).toBeVisible();
    await expect(page.locator('#daily-create-days')).toBeVisible();
    await expect(page.locator('#daily-create-group-size')).toBeVisible();
    await expect(page.locator('#daily-create-qualifiers')).toBeVisible();
    await expect(page.locator('#daily-create-game-type')).toHaveValue('Standard');
    await expect(page.locator('#daily-create-setup')).toHaveValue('Standard starting position');
    await expect(page.locator('#arena-create-control')).toHaveCount(0);
    await expect(page.locator('#arena-create-duration')).toHaveCount(0);
    await expect(page.locator('#arena-create-late-join')).toHaveCount(0);

    await page.locator('#daily-create-description').fill('A server-timed correspondence event.');
    await page.locator('#daily-create-days').selectOption('1');
    await page.locator('#daily-create-group-size').selectOption('4');
    await page.locator('#daily-create-qualifiers').selectOption('2');
    await page.locator('#arena-create-capacity').fill('4');
    await page.locator('#arena-create-type').selectOption('live');
    await expect(page.locator('#arena-create-control')).toHaveValue('bullet-2-1');
    await page.locator('#arena-create-type').selectOption('daily');
    await expect(page.locator('#daily-create-description')).toHaveValue('A server-timed correspondence event.');

    await page.locator('#arena-create-name').fill('Daily UX Contract');
    await page.locator('#arena-create-submit').click();
    await expect.poll(() => harness.commands.some(command => command.eventType === 'daily.create')).toBe(true);
    const creation = harness.commands.find(command => command.eventType === 'daily.create');
    expect(creation.payload).toMatchObject({
        name: 'Daily UX Contract', description: 'A server-timed correspondence event.',
        daysPerMove: 1, groupSize: 4, qualifiersPerGroup: 2, capacity: 4
    });
    for (const forbidden of [
        'registrationClosesAt', 'timeControlId', 'durationMinutes', 'lateJoin', 'pool', 'baseMs', 'incrementMs'
    ]) expect(creation.payload).not.toHaveProperty(forbidden);
});

test('directory create CTA resets scroll, focuses the form, and gives filters readable widths', async ({ page }, testInfo) => {
    harnesses.get(page).state.permissions.tournamentOrganizer = true;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/online/tournaments?directory=1');

    const create = page.locator('#tournament-directory-create');
    await expect(create).toBeVisible();
    const widths = await page.locator('#arena-filters').evaluate(filters => {
        const width = selector => filters.querySelector(selector).getBoundingClientRect().width;
        return {
            search: width('#arena-search'), status: width('#arena-status-filter'),
            type: width('#arena-control-filter'), rating: width('#arena-rating-filter'),
            organizer: width('#arena-identity-filter')
        };
    });
    expect(widths.search).toBeGreaterThan(widths.organizer * 2);
    expect(widths.status).toBeGreaterThanOrEqual(145);
    expect(widths.type).toBeGreaterThanOrEqual(155);
    expect(widths.rating).toBeGreaterThanOrEqual(205);
    expect(widths.organizer).toBeGreaterThanOrEqual(225);
    const filterTextFits = await page.locator('#arena-filters select').evaluateAll(selects => selects.every(select => (
        select.clientWidth >= 140 && select.scrollWidth <= select.clientWidth + 1
    )));
    expect(filterTextFits).toBe(true);
    expect(await page.locator('#tournament-directory-dialog').evaluate(element => element.clientWidth)).toBeGreaterThan(1320);
    if (process.env.CAISSA_CAPTURE_DIRECTORY_UX === '1') {
        await page.screenshot({ path: testInfo.outputPath('directory-filters-desktop.png') });
    }

    await page.locator('#directory-panel-current').evaluate(element => { element.style.minHeight = '1600px'; });
    await page.locator('#arena-directory').evaluate(element => { element.scrollTop = 900; });
    expect(await page.locator('#arena-directory').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await create.focus();
    await create.press('Enter');

    await expect(page.locator('#directory-panel-create')).toBeVisible();
    await expect(page.locator('#arena-create-title')).toBeFocused();
    expect(await page.locator('#arena-directory').evaluate(element => element.scrollTop)).toBeLessThanOrEqual(1);
    const geometry = await page.locator('#arena-create-title').evaluate(element => {
        const title = element.getBoundingClientRect();
        const scroller = element.closest('#arena-directory').getBoundingClientRect();
        return { titleTop: title.top, scrollerTop: scroller.top, scrollerBottom: scroller.bottom };
    });
    expect(geometry.titleTop).toBeGreaterThanOrEqual(geometry.scrollerTop);
    expect(geometry.titleTop).toBeLessThan(geometry.scrollerBottom);
    if (process.env.CAISSA_CAPTURE_DIRECTORY_UX === '1') {
        await page.screenshot({ path: testInfo.outputPath('directory-create-desktop.png') });
    }
    await page.locator('#arena-create-submit').scrollIntoViewIfNeeded();
    await expect(page.locator('#arena-create-submit')).toBeVisible();
});

test('creation CTA is independent of official organizer status and submission remains server-permitted', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.capabilities.tournamentCreation = false;
    harness.capabilities.dailyTournamentCreation = false;
    await page.goto('/online/tournaments?directory=1');
    await expect(page.locator('#tournament-directory-create')).toBeHidden();

    harness.capabilities.tournamentCreation = true;
    harness.state.permissions.communityTournamentCreator = false;
    await page.reload();
    await expect(page.locator('#tournament-directory-create')).toBeVisible();
    await page.locator('#tournament-directory-create').click();
    await expect(page.locator('#online-toast')).toContainText('not enabled');
    await expect(page.locator('#directory-panel-create')).toBeHidden();

    harness.state.permissions.communityTournamentCreator = true;
    await page.reload();
    await expect(page.locator('#tournament-directory-create')).toBeVisible();
    await page.locator('#tournament-directory-create').click();
    await expect(page.locator('#directory-panel-create')).toBeVisible();
    await expect(page.locator('#weekly-admin-controls')).toHaveCount(0);
});

test('directory filters reflow without truncation or horizontal overflow on tablet', async ({ page }) => {
    harnesses.get(page).state.permissions.tournamentOrganizer = true;
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/online/tournaments?directory=1');

    const layout = await page.locator('#arena-filters').evaluate(filters => {
        const controls = [...filters.querySelectorAll('input, select')].map(control => {
            const box = control.getBoundingClientRect();
            return { width: box.width, top: Math.round(box.top) };
        });
        const dialog = filters.closest('dialog');
        return {
            controls,
            overflow: dialog.scrollWidth - dialog.clientWidth
        };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(new Set(layout.controls.map(control => control.top)).size).toBe(2);
    expect(layout.controls[0].width).toBeGreaterThan(layout.controls[1].width * 1.8);
    expect(layout.controls[3].width).toBeGreaterThanOrEqual(300);
    expect(layout.controls[4].width).toBeGreaterThanOrEqual(300);
});

test('2+1 is selectable for New Game and tournament creation stays within a phone viewport', async ({ page }, testInfo) => {
    const harness = harnesses.get(page);
    harness.state.permissions.tournamentOrganizer = true;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/online');
    await page.locator('[data-control="bullet-2-1"]').click();
    await page.locator('#find-game').click();
    await expect.poll(() => harness.commands.some(command => command.eventType === 'queue.join')).toBe(true);
    const queued = harness.commands.find(command => command.eventType === 'queue.join');
    expect(queued.payload).toMatchObject({ timeControlId: 'bullet-2-1' });

    await page.locator('#browse-tournaments').click();
    const create = page.locator('#tournament-directory-create');
    await expect(create).toBeVisible();
    const createBox = await create.boundingBox();
    expect(createBox.x).toBeGreaterThanOrEqual(0);
    expect(createBox.x + createBox.width).toBeLessThanOrEqual(390);
    await create.click();
    await expect(page.locator('#arena-create-title')).toBeFocused();
    const overflow = await page.locator('#arena-create-form').evaluate(element => ({
        form: element.scrollWidth - element.clientWidth,
        dialog: element.closest('dialog').scrollWidth - element.closest('dialog').clientWidth
    }));
    expect(overflow.form).toBeLessThanOrEqual(1);
    expect(overflow.dialog).toBeLessThanOrEqual(1);
    if (process.env.CAISSA_CAPTURE_DIRECTORY_UX === '1') {
        await page.screenshot({ path: testInfo.outputPath('directory-create-mobile.png') });
    }
});

for (const days of [1, 3, 5, 7, null]) {
    test(`Daily context and directory use the saved move period (${days ?? 'unknown'})`, async ({ page }) => {
        const state = harnesses.get(page).state;
        const summary = { ...dailyTournament(), pool: 'daily', myState: 'registered' };
        delete summary.daysPerMove;
        state.arena.current = summary;
        state.arena.tournaments = [summary];
        state.daily.tournaments = [{ ...summary, daysPerMove: days }];
        state.daily.current = { ...dailyTournament(), id: weeklyId, daysPerMove: 7 };

        await page.goto('/online');
        const label = days ? `${days} ${days === 1 ? 'day' : 'days'} / move` : 'Daily';
        await expect(page.locator('#arena-context-meta')).toHaveText(`${label} · Unrated · Registration open`);
        await page.goto('/online/tournaments?directory=1');
        await page.locator('#directory-tab-schedule').click();
        const cards = page.locator('#arena-schedule-list .arena-card');
        await expect(cards).toHaveCount(1);
        await expect(cards).toContainText(label + ' ·');
    });
}

test('ordinary member joins Daily, sees persistence, and opens the correspondence board', async ({ page }) => {
    await page.goto('/online/tournaments?directory=1');
    await page.locator('#directory-tab-schedule').click();
    await expect(page.locator('.arena-card')).toHaveCount(2);
    await expect(page.locator('#weekly-featured')).toHaveCount(0);
    await expect(page.locator('#arena-schedule-list')).toContainText('Official series · Saturdays of Chess');
    await expect(page.locator('#tournament-directory-create')).toBeVisible();
    await expect(page.locator('#arena-create-repeat')).toHaveCount(0);
    await expect(page.locator('#weekly-admin-controls')).toHaveCount(0);

    const dailyCard = page.locator('.arena-card').filter({ hasText: 'Daily Correspondence Test' });
    await expect(dailyCard).toContainText('7 days / move');
    await dailyCard.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(page.locator('#online-toast')).toContainText('Registered for the Daily tournament.');
    expect(harnesses.get(page).commands.filter(command => command.eventType === 'daily.join')).toHaveLength(1);

    await page.locator('#tab-games').click();
    await expect(page.locator('.daily-game-row')).toHaveCount(1);
    await expect(page.locator('.daily-game-row')).toContainText('YOUR MOVE');
    await page.locator('.daily-game-row').click();
    await expect(page.locator('#workspace-title')).toContainText('Playing Opponent');
    await expect(page.locator('#clock-bottom')).toContainText(/d|h|m/);
    expect(harnesses.get(page).commands.some(command => command.eventType === 'daily.sync'
        && command.payload.gameId === gameId)).toBe(true);

    await page.reload();
    await page.locator('#arena-directory').click();
    await page.locator('#directory-tab-schedule').click();
    const persisted = page.locator('.arena-card').filter({ hasText: 'Daily Correspondence Test' });
    await expect(persisted.getByRole('button', { name: 'Registered' })).toBeDisabled();
});

function dailyTournament() {
    return {
        id: dailyId, name: 'Daily Correspondence Test', status: 'registration_open', rated: false,
        startsAt: '2026-11-24T23:00:00.000Z',
        registrationClosesAt: '2026-11-24T23:00:00.000Z',
        daysPerMove: 7, groupSize: 4, capacity: 16, participantCount: 0,
        myState: null, playCategory: 'daily'
    };
}

function weeklyTournament() {
    return {
        id: weeklyId, name: 'Morning Arena · 2026-11-28', format: 'arena', status: 'scheduled',
        pool: 'blitz', baseMs: 300_000, incrementMs: 0, rated: false,
        startsAt: '2026-11-28T16:00:00.000Z', endsAt: '2026-11-28T17:00:00.000Z',
        durationMinutes: 60, lateJoin: true, capacity: 100, participantCount: 0,
        joined: false, myState: null, playCategory: 'live', source: 'official', seriesKind: 'official',
        seriesSlug: 'saturdays-of-chess-s001', featured: true
    };
}

function dailyGame() {
    return {
        id: gameId, tournament_id: dailyId, status: 'active', version: 1, rated: false,
        pool: 'daily', play_category: 'daily', days_per_move: 7,
        move_deadline_at: '2026-11-30T22:00:00.000Z',
        white_clerk_id: 'daily_player', black_clerk_id: 'daily_opponent',
        white_display_name: 'Daily Player', black_display_name: 'Opponent',
        white_rating_before: 1500, black_rating_before: 1500,
        initial_fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: [], ply: 0, turn: 'white', white_time_ms: 0, black_time_ms: 0,
        clock_started_at: null, draw_offer_by: null
    };
}

test('background Live polling preserves a selected Daily board until explicit Return to game', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.state.daily.games = [dailyGame()];
    await page.goto('/online?games=daily');
    await page.locator('.daily-game-row').click();
    const title = page.locator('#workspace-title');
    await expect(title).toContainText('Playing Opponent');
    harness.state.daily.game = null;
    harness.state.game = {
        ...dailyGame(), id: weeklyId, tournament_id: null, pool: 'blitz', play_category: 'live',
        black_clerk_id: 'live_player', black_display_name: 'Live player', days_per_move: null,
        move_deadline_at: null, white_time_ms: 300000, black_time_ms: 300000,
        clock_started_at: '2026-11-23T22:00:00.000Z'
    };
    let polls = 0;
    harness.beforeState = async () => { polls++; };
    await expect.poll(() => polls, { timeout: 12000 }).toBeGreaterThanOrEqual(2);
    await expect(title).toContainText('Playing Opponent');
    await expect(page.locator('#clock-bottom')).toContainText(/d|h|m/);
    await page.locator('#tab-lobby').click();
    await page.locator('#return-to-game').click();
    await expect(title).toContainText('Playing Live player');
});

test('a member posts and cancels a seven-day offer and accepts an open seat', async ({ page }) => {
    const harness = harnesses.get(page);
    harness.capabilities.dailyOffers = true;
    harness.state.daily.offers = [];
    await page.goto('/online');
    const composer = page.locator('#daily-offer-composer');
    const tile = page.locator('#time-controls #daily-control');
    const custom = page.locator('[data-control="custom"]');
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 850 });
        await expect(tile).toBeVisible();
        const dailyBox = await tile.boundingBox();
        const customBox = await custom.boundingBox();
        expect(dailyBox.y).toBeCloseTo(customBox.y, 0);
        expect(dailyBox.x).toBeGreaterThan(customBox.x);
    }
    await tile.click();
    await expect(page.locator('#find-game')).toBeHidden();
    await custom.click();
    await expect(composer).toBeHidden();
    await expect(page.locator('#custom-clock')).toBeVisible();
    await tile.click();
    await expect(composer.getByLabel('Days per move')).toHaveValue('7');
    await composer.getByRole('button', { name: 'Post unrated challenge' }).click();
    const panel = page.locator('#lobby-panel-offers');
    const rows = panel.locator('#daily-offer-list tr');
    await expect(rows.first()).toContainText('You');
    await expect(rows.first()).toContainText('7 days/move');
    expect(harness.commands.find(command => command.eventType === 'daily.offer.create').payload.daysPerMove).toBe(7);
    const daily = page.locator('#games-panel-daily');
    await page.locator('#tab-games').click();
    await expect(daily).toContainText('You');
    await expect(daily.getByText('No Daily games')).toHaveCount(0);
    await daily.getByRole('button', { name: 'Cancel' }).click();
    await expect(daily.getByText('No Daily games')).toBeVisible();
    harness.state.daily.liveQueue = [{ id: weeklyId, displayName: 'BlitzKnight', rating: 1520,
        baseMs: 300000, incrementMs: 0, rated: false }];
    harness.state.daily.offers = [{ id: gameId, displayName: 'DailyKnight', rating: 1500, mine: false, daysPerMove: 7 }];
    await page.goto('/online?games=daily');
    await expect(daily).toContainText('DailyKnight');
    await expect(daily.locator('tbody tr').first()).toContainText('BlitzKnight');
    await page.locator('#tab-lobby').click();
    await page.locator('#lobby-tab-offers').click();
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('BlitzKnight15205+0Live');
    await expect(rows.nth(1)).toContainText('DailyKnight15007 days/moveDaily');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel.getByRole('button', { name: 'Join' })).toBeInViewport();
    await page.locator('#tab-games').click();
    await daily.getByRole('button', { name: 'Join' }).click();
    await expect(page.locator('#workspace-title')).toContainText('Playing Opponent');
});

test('a completed Daily opens its final group and shows the saved period', async ({ page }) => {
    const state = harnesses.get(page).state;
    const finished = { ...dailyTournament(), status: 'completed', daysPerMove: 1, myState: 'finished',
        finalGroupId: gameId, standings: [{ rank: 1, displayName: 'Daily Player', points: 3, tieBreak: 9 }] };
    state.daily.current = finished;
    state.daily.tournaments = [finished];
    state.arena.current = { ...finished, playCategory: 'live', daysPerMove: null, format: 'round-robin' };
    await page.goto('/online/tournaments?directory=1&tournament=' + dailyId);
    await expect(page.locator('#daily-final-standings tbody tr')).toHaveText('1Daily Player39');
    await expect(page.locator('#arena-detail-control')).toHaveText('1 day / move');
});

test('a finished Daily moves to History on sync while available Live offers and ongoing games stay visible', async ({ page }) => {
    const { state, capabilities } = harnesses.get(page);
    capabilities.dailyOffers = true;
    const playing = dailyGame();
    const other = { ...playing, id: weeklyId, black_display_name: 'Second opponent' };
    state.daily.games = [playing, other];
    state.daily.liveQueue = [{ displayName: 'BlitzKnight', baseMs: 300000, incrementMs: 0 }];
    state.daily.offers = [];
    await page.goto('/online?games=daily');
    const daily = page.locator('#games-panel-daily');
    await expect(daily.locator('.daily-game-row')).toHaveCount(2);
    const drawn = { ...playing, version: 2, status: 'completed', result: '1/2-1/2', termination: 'draw_agreed' };
    const previous = { ...drawn, id: dailyId, black_display_name: 'Older opponent' };
    state.daily.games = [other];
    state.daily.recentGames = [drawn, previous];
    state.recentGames = [drawn, other];
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(daily.locator('.daily-game-row')).toHaveCount(1);
    await expect(daily.locator('.daily-game-row')).toContainText('Second opponent');
    await expect(daily).toContainText('BlitzKnight');
    await page.locator('#games-tab-history').click();
    const results = page.locator('#games-list .game-row');
    await expect(results).toHaveCount(2);
    await expect(results.filter({ hasText: 'Older opponent' })).toHaveCount(1);
    await expect(results.first()).toContainText('1/2-1/2');
    await page.reload();
    await expect(daily.locator('.daily-game-row')).toHaveCount(1);
    await page.locator('#games-tab-history').click();
    await expect(results).toHaveCount(2);
});

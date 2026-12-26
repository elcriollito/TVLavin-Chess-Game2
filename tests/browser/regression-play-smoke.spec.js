import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { instrumentPlay, loadPosition, playMove } from '../play/playwright-helpers.js';
import { positions } from '../play/fixtures/positions.js';

test('compact final regression smoke crosses every critical Play handoff', async ({ page }) => {
    await instrumentPlay(page, { autoReply: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/games?simplified=1');
    await expect(page.locator('.caissa-games-panel')).toBeVisible();
    await page.locator('[data-games-primary]').click();

    await loadPosition(page, positions.checkmateInOne.fen);
    await playMove(page, positions.checkmateInOne.from, positions.checkmateInOne.to);
    await expect(page.locator('.caissa-post-game')).toBeVisible();
    await expect(page.locator('[data-post-game-action="analyze"]')).toBeEnabled();
    const playUrl = page.url();
    await expect(page.locator('body[data-caissa-play-v2-entry="official"]')).toHaveCount(1);
    await expect(page.locator('#analyzeSection, [data-caissa-analyze-v2]')).toHaveCount(0);
    const game = await page.evaluate(() => {
        const post = window.CaissaPostGameExperienceInstance.getSnapshot();
        const record = window.CaissaGameRecord.buildFromPlay();
        return { recordId: post.gameRecordId, result: post.result.value, termination: post.result.termination,
            ...record.position, pgn: record.notation.pgn, selectedPly: record.moves.count };
    });
    expect(game).toMatchObject({ result: '1-0', termination: 'checkmate', selectedPly: 1,
        initialFen: positions.checkmateInOne.fen, recordId: expect.any(String) });
    expect(game.pgn).toContain('Qg7# 1-0');

    // Mentor is a native action hidden in the minimal postgame UI. Exercise it
    // before leaving the document, just as in play-post-game-exits.
    await expect(page.locator('[data-post-game-action="mentor-review"]')).toBeHidden();
    expect(await page.evaluate(() => window.CaissaPostGameExperienceInstance.execute('mentor-review')))
        .toMatchObject({ ok: true });
    await expect(page.locator('[data-native-mentor-review]')).toBeVisible();
    expect(page.url()).not.toMatch(/(?:pgn|fen|token|handoff)=/i);
    await page.getByRole('button', { name: 'Back to PostGame' }).click();
    await expect(page.locator('.caissa-post-game')).toBeVisible();
    expect(await page.evaluate(() => window.CaissaPostGameExperienceInstance.getSnapshot()))
        .toMatchObject({ gameRecordId: game.recordId, result: { value: game.result }, busyAction: null });

    await page.evaluate(() => {
        window.__originalPlayDocument = true;
        addEventListener('pagehide', () => {
            const { workersCreated, workersTerminated } = window.__caissaPlayHarness.snapshot();
            sessionStorage.setItem('test:play-workers', JSON.stringify([workersCreated, workersTerminated]));
        }, { once: true });
    });
    const documents = [];
    const external = [];
    page.on('request', request => {
        if (new URL(request.url()).origin !== new URL(playUrl).origin) {
            external.push([request.url(), request.headers().referer, request.postData()].join(' '));
        }
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url());
    });
    await Promise.all([
        page.waitForURL(/\/analyze\?handoff=/, { waitUntil: 'domcontentloaded' }),
        page.locator('[data-post-game-action="analyze"]').click()
    ]);
    await expect(page).toHaveURL(/\/analyze\?handoff=[A-Za-z0-9_-]{12,120}$/);
    const analyzerUrl = page.url();
    const url = new URL(analyzerUrl);
    expect(url.origin).toBe(new URL(playUrl).origin);
    expect(documents).toEqual([analyzerUrl]);
    for (const value of [game.recordId, game.pgn, game.initialFen, game.finalFen]) {
        expect(decodeURIComponent(analyzerUrl)).not.toContain(value);
    }
    const token = url.searchParams.get('handoff');
    const assertAnalyzer = async () => {
        await expect(page.locator('#analyzeSection')).toHaveClass(/active/);
        await expect(page.locator('[data-caissa-analyze-v2]')).toHaveAttribute('data-analyze-v2-ready', 'true');
        await expect(page.locator('body[data-caissa-play-v2-entry], #analyzeSection > .analyze-layout')).toHaveCount(0);
        await expect(page.locator('#analyzeChessboard .caissa-board')).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.AnalyzeSection?.loadedGame?.recordId)).toBe(game.recordId);
        const proof = await page.evaluate(token => {
            const section = window.AnalyzeSection;
            const workers = window.__caissaPlayHarness.snapshot();
            const handoff = window.CaissaAnalyzeHandoff.resolve(token);
            return {
                playDocument: Boolean(window.__originalPlayDocument),
                playWorkers: JSON.parse(sessionStorage.getItem('test:play-workers')),
                owners: workers.workersCreated - workers.workersTerminated,
                entries: Object.keys(sessionStorage).filter(k => k.startsWith('caissa:analyze:handoff:v1:')).length,
                persisted: Object.keys(localStorage).some(k => k.includes(token)),
                payload: handoff.value?.payload, active: section.activeHandoffId === handoff.value?.handoffId,
                source: section.loadedGame.source, pgn: section.loadedGame.pgn, fen: section.getGame().fen(),
                ply: section.currentMoveIndex + 1
            };
        }, token);
        expect(proof).toMatchObject({ playDocument: false, playWorkers: [1, 1], owners: 1, entries: 1,
            persisted: false, active: true, payload: { ...game, recordStatus: 'completed' },
            source: 'Play handoff', pgn: game.pgn, fen: game.finalFen, ply: game.selectedPly });
    };
    await assertAnalyzer();
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(playUrl);
    await expect(page.getByRole('tab', { name: 'Play Game' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#playSection #chessboard .board-b72b1')).toBeVisible();
    await expect(page.locator('#analyzeSection')).toHaveCount(0);
    const back = await page.evaluate(token => ({
        restored: Boolean(window.__originalPlayDocument),
        active: window.App.gameActive,
        workers: window.CaissaPlayV2BotWorkerReadiness?.getSnapshot().activeWorkerCount ?? 0,
        post: window.CaissaPostGameExperienceInstance.getSnapshot(),
        retained: window.CaissaAnalyzeHandoff.resolve(token).value?.payload
    }), token);
    expect(back).toMatchObject({ active: false, workers: 0, retained: game });
    // BFCache restores PostGame. A fresh Play document starts idle, with
    // the same completed game still available via browser Forward.
    if (back.restored || back.post.visible) {
        await expect(page.locator('.caissa-post-game')).toBeVisible();
        expect(back.post).toMatchObject({ gameRecordId: game.recordId, result: { value: game.result }, busyAction: null });
    } else {
        await expect(page.locator('[data-games-primary]')).toBeEnabled();
        expect(back.post.gameRecordId).toBeNull();
    }
    await page.goForward({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(analyzerUrl);
    await assertAnalyzer();
    for (const secret of [token, game.recordId, game.pgn, game.initialFen, game.finalFen]) {
        expect(external.some(text => text.includes(secret) || text.includes(encodeURIComponent(secret)))).toBe(false);
    }
    // No opener, same origin and browser profile. The URL alone cannot grant access.
    const otherTab = await page.context().newPage();
    await otherTab.goto(analyzerUrl);
    await expect(otherTab.locator('[data-caissa-analyze-v2]')).toHaveAttribute('data-analyze-v2-ready', 'true');
    expect(await otherTab.evaluate(token => ({
        resolved: window.CaissaAnalyzeHandoff.resolve(token).ok,
        record: window.AnalyzeSection.loadedGame?.recordId ?? null
    }), token)).toEqual({ resolved: false, record: null });
    await otherTab.close();
});

test('compact Play preserves a single board and worker across modes, promotion and themes', async ({ page, browserName }) => {
    await instrumentPlay(page, { autoReply: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/play/games?simplified=1');
    await page.locator('[data-games-primary]').click();
    await expect.poll(() => page.evaluate(() => window.App.gameActive)).toBe(true);
    await page.evaluate(() => window.newGame({ mode: 'analysis', color: 'white', timeControl: 0 }));

    for (const mode of ['bots', 'coach']) {
        await page.evaluate(value => window.CaissaPlayRouteController.navigate(`/play/${value}?simplified=1`), mode);
        await expect(page.locator(`[data-shell-mode="${mode}"]`)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('.caissa-simplified-shell__context')).toBeVisible();
    }
    await expect(page.locator('[data-shell-mode="players"],[data-players-panel]')).toHaveCount(0);

    await page.evaluate(() => window.CaissaPlayRouteController.navigate('/play/games?simplified=1'));
    await loadPosition(page, positions.whitePromotion.fen);
    await playMove(page, positions.whitePromotion.from, positions.whitePromotion.to);
    await expect(page.locator('#promotionModal')).toHaveClass(/show/);
    await page.evaluate(() => window.handlePromotion('q'));
    await page.evaluate(() => window.CaissaPlayThemes.applyTheme('caissa-light'));

    const proof = await page.evaluate(() => ({
        boards: document.querySelectorAll('#playSection #chessboard .board-b72b1').length,
        workers: window.__caissaPlayHarness.snapshot().workersCreated,
        liveRegions: document.querySelectorAll('.caissa-simplified-shell [aria-live]').length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        theme: document.body.dataset.caissaPlayTheme,
        humanInfrastructure: Boolean(window.CaissaHumanPlayInfrastructure)
    }));
    expect(proof).toMatchObject({ boards: 1, workers: 1, liveRegions: 3, theme: 'caissa-light', humanInfrastructure: false });
    expect(proof.overflow, browserName).toBeLessThanOrEqual(2);
    const axe = await new AxeBuilder({ page }).include('.caissa-simplified-shell').analyze();
    expect(axe.violations).toEqual([]);
});

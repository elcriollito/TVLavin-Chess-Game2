import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { instrumentPlay } from '../play/playwright-helpers.js';

test.beforeEach(async ({ page }) => {
    await instrumentPlay(page);
});

test('keyboard tabs activate routes, retain roving focus, and hide inactive panels from Tab order', async ({ page }) => {
    await page.goto('/play/games?simplified=1');
    const games = page.getByRole('tab', { name: 'Play Game' });
    await games.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(/\/play\/bots$/);
    await expect(page.getByRole('tab', { name: 'Play Bots' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Play Bots' })).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('End');
    await expect(page).toHaveURL(/\/play\/coach$/);
    await expect(page.getByRole('tab', { name: 'Play Coach' })).toHaveCount(1);
    await expect(page.getByRole('tab', { name: 'Players' })).toHaveCount(0);
});

test('bounded shell and readiness live regions do not announce raw evaluation values', async ({ page }) => {
    await page.goto('/play/games?simplified=1');
    const proof = await page.evaluate(() => {
        const shell = document.querySelector('[data-caissa-simplified-shell]');
        const before = window.CaissaSimplifiedPlayShellInstance.inspect();
        window.CaissaEvaluationRailInstance.setLoading();
        window.CaissaEvaluationRailInstance.setError();
        return {
            regions: shell.querySelectorAll('[aria-live]').length,
            readinessRegions: shell.querySelectorAll('[data-games-status][aria-live]').length,
            railLive: document.querySelector('#evalBar').hasAttribute('aria-live'),
            text: [...shell.querySelectorAll('[aria-live]')].map(node => node.textContent),
            snapshot: window.CaissaSimplifiedPlayShellInstance.inspect().accessibility,
            boardSame: before.boardAdapterId === window.App.boardAdapter.getSnapshot().adapterId
        };
    });
    expect(proof.regions).toBe(3);
    expect(proof.readinessRegions).toBe(1);
    expect(proof.railLive).toBe(false);
    expect(proof.text.join(' ')).not.toMatch(/[+-]\d+\.\d|mate in \d/i);
    expect(proof.snapshot.announcements.queueDepth).toBeLessThanOrEqual(8);
    expect(proof.boardSame).toBe(true);
});

test('focus is visible, touch targets pass, and blocked modes add no tab stops', async ({ page }) => {
    await page.goto('/play/games?simplified=1');
    const tab = page.getByRole('tab', { name: 'Play Game', exact: true });
    await tab.focus();
    const proof = await page.evaluate(() => {
        const focused = document.activeElement;
        const style = getComputedStyle(focused);
        const targets = [...document.querySelectorAll(
            '[data-caissa-simplified-shell] button:not(:disabled), [data-caissa-simplified-shell] summary, [data-caissa-simplified-shell] input:not(:disabled)'
        )].filter(node => node.getClientRects().length);
        return {
            outlineWidth: parseFloat(style.outlineWidth),
            minTarget: Math.min(...targets.map(node => node.getBoundingClientRect().height)),
            rowStops: document.querySelectorAll(
                '[data-presence-row][tabindex], [data-challenge-row][tabindex]'
            ).length,
            overflow: document.documentElement.scrollWidth <= innerWidth + 1
        };
    });
    expect(proof.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(proof.minTarget).toBeGreaterThanOrEqual(44);
    expect(proof.rowStops).toBe(0);
    expect(proof.overflow).toBe(true);
});

test('dark, light, system, reduced motion, forced colors, zoom reflow, and Axe safeguards pass', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none', colorScheme: 'light' });
    await page.setViewportSize({ width: 640, height: 720 });
    await page.goto('/play/games?simplified=1');
    const proof = await page.evaluate(() => {
        window.CaissaPlayThemes.applyTheme('system');
        document.documentElement.style.zoom = '2';
        const shell = document.querySelector('[data-caissa-simplified-shell]');
        const focused = shell.querySelector('[role="tab"][tabindex="0"]');
        focused.focus();
        return {
            theme: document.body.dataset.caissaPlayTheme,
            reduced: window.CaissaPlayAccessibility.getReducedMotion(),
            outline: getComputedStyle(focused).outlineStyle,
            bounded: document.documentElement.scrollWidth <= innerWidth + 2
        };
    });
    expect(proof).toMatchObject({
        theme: 'caissa-light', reduced: true, outline: 'solid', bounded: true
    });
    // WebKit can expose the new theme attribute before it paints the light palette.
    // Confirm both sides of the contrast pair before Axe samples the whole shell.
    await expect(page.locator('.caissa-simplified-shell__board-stage')).toHaveCSS('background-color', 'rgb(217, 207, 191)');
    for (const name of ['#playerWhiteName', '#playerBlackName'])
        await expect(page.locator(name)).toHaveCSS('color', 'rgb(33, 29, 24)');
    const results = await new AxeBuilder({ page }).include('[data-caissa-simplified-shell]').analyze();
    expect(results.violations.filter(item => ['critical', 'serious'].includes(item.impact))).toEqual([]);
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active', colorScheme: 'light' });
    expect(await page.evaluate(() => ({
        forced: window.CaissaPlayAccessibility.getForcedColors(),
        outline: getComputedStyle(document.activeElement).outlineStyle
    }))).toEqual({ forced: true, outline: 'solid' });
});

test('promotion semantics and canonical Play, FICS, and Analyze isolation remain intact', async ({ page }) => {
    await page.goto('/play/games?simplified=1');
    await expect(page.locator('#promotionModal')).toHaveAttribute('role', 'dialog');
    await expect(page.locator('#promotionModal')).toHaveAttribute('aria-labelledby', 'promotion-title');
    await expect(page.locator('#chessboard .caissa-board')).toHaveAttribute('aria-description', /read only/i);
    await page.goto('/');
    await expect(page).toHaveURL('/');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.caissa-chess.org/');
    await expect(page.locator('#home-title')).toBeVisible();
    const launch = page.locator('a.text-link[data-tool="play"]');
    await expect(launch).toHaveAttribute('href', '/play');
    await launch.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/play$/);
    await expect(page.locator('#playSection')).toHaveClass(/active/);
    await expect(page.locator('#analyzeSection, [data-caissa-analyze-v2]')).toHaveCount(0);
    for (const selector of ['#yahooClassicSection', '#ficsSection'])
        await expect(page.locator(selector)).not.toHaveAttribute('data-caissa-accessibility-owner');
    await page.goto('/play/games');
    await expect(page.locator('[data-caissa-simplified-shell]')).toBeVisible();
});

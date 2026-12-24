import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { startChroniclesLocal } from '../../scripts/chronicles-local.mjs';

const dependencies = process.env.CAISSA_LOCAL_TEST_DEPS;
const importDependency = dependencies ? createRequire(resolve(dependencies, 'package.json')) : createRequire(import.meta.url);
const { chromium, webkit, devices, expect } = importDependency('@playwright/test');
const axePath = importDependency.resolve('axe-core/axe.min.js');

for (const [label, engine, options] of [
    ['desktop Chromium', chromium, { viewport: { width: 1366, height: 850 } }],
    ['mobile WebKit (iPhone emulation)', webkit, devices['iPhone 13']]
]) test(label + ' completes the Chronicles user journey', { timeout: 90000 }, async t => {
    const server = await startChroniclesLocal({
        port: 0,
        transformDocument: (_mapped, html) => html.replace(/<script[^>]+caissa-auth\.js[^>]*><\/script>/gu, '')
    });
    let browser;
    t.after(async () => {
        try { await browser?.close(); } finally {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        }
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await engine.launch();
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    await context.addInitScript(() => localStorage.setItem('caissa_onboarding_completed', 'true'));
    await context.route('**/*', route => route.request().url().startsWith(origin + '/')
        ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => { if (page.url().includes('/tournaments/')) errors.push(error.message); });
    const heading = (name, level = 1) => page.getByRole('heading', { name, level, exact: true });
    const assertFits = () => expect.poll(() => page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const goto = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    const testAccount = name => page.getByRole('navigation', { name: 'Local test accounts' }).getByRole('link', { name, exact: true });
    const assertArena = () => expect(heading('Autumn Arena')).toBeVisible();

    await goto('/online/tournaments');
    await expect(page.locator('#panel-tournaments a[href="/tournaments/history"]')).toHaveCount(0);
    await goto('/history');
    const archiveNav = page.getByRole('navigation', { name: 'Tournament archives' });
    await expect(archiveNav.getByRole('link', { name: 'Daily Hub' })).toBeVisible();
    await archiveNav.getByRole('link', { name: 'Tournament Archive', exact: true }).click();
    await expect(heading('Tournament Archive')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(page.getByRole('status')).toHaveText('End of results.');
    await page.getByRole('searchbox', { name: 'Name', exact: true }).fill('Autumn');
    await page.getByLabel('Date (UTC)').fill('2026-11-20');
    await page.getByLabel('Pace').selectOption('Blitz');
    await page.getByLabel('Format').selectOption('arena');
    await page.getByLabel('Event identity').selectOption('community');
    await page.getByRole('button', { name: 'Filter results' }).click();
    await page.getByRole('link', { name: 'Autumn Arena' }).click();
    await assertArena();
    await expect(page.getByRole('table', { name: 'Final standings' })).toContainText('Ada Knight');
    await expect(page.getByText('Medal recognition is pending.')).toBeVisible();
    await page.getByRole('link', { name: '1-0', exact: true }).click();
    await expect(heading('Tournament game')).toBeVisible();
    await expect(page.getByText(/synthetic sample/u)).toBeVisible();
    await page.getByRole('link', { name: 'Back to tournament' }).click();
    await assertArena();
    await testAccount('Revoke sample permissions').click();
    await expect(page.getByRole('link', { name: '1-0', exact: true })).toHaveCount(0);
    await expect(page.getByText('1-0', { exact: true })).toBeVisible();
    await expect(page.getByText('Ada Knight', { exact: true })).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('link', { name: '1-0', exact: true })).toHaveCount(0);
    await testAccount('Restore sample permissions').click();
    await expect(page.getByRole('link', { name: '1-0', exact: true })).toBeVisible();

    await page.getByRole('link', { name: 'Daily Hub', exact: true }).click();
    await expect(heading('Daily Hub')).toBeVisible();
    for (const state of ['Open', 'Upcoming', 'In progress', 'Completed']) await expect(heading(state, 2)).toBeVisible();
    await page.getByRole('link', { name: 'CAISSA Daily Championship' }).click();
    await expect(heading('CAISSA Daily Championship')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Round 1 · Group 1' })).toContainText('Qualified');
    await expect(page.getByRole('table', { name: 'Round 2 · Group 1' })).toContainText('Ada Knight');
    await assertFits();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('table', { name: 'Round 2 · Group 1' })).toBeVisible();

    await goto('/history');
    await expect(page.locator('#openLibraryFromHistory')).toBeVisible();
    const my = page.getByRole('button', { name: 'My Tournaments', exact: true });
    await my.focus();
    await page.keyboard.press('Enter');
    await expect(my).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Sign in to see My Tournaments.')).toBeVisible();
    await assertFits();
    await testAccount('Ada').click();
    const arenaCard = page.locator('#chronicles-personal article').filter({ hasText: 'Autumn Arena' });
    await expect(arenaCard).toContainText('Place 1');

    let releaseDelayedPersonal;
    let markDelayedPersonalStarted;
    const delayedPersonalStarted = new Promise(resolve => { markDelayedPersonalStarted = resolve; });
    const delayedPersonal = new Promise(resolve => { releaseDelayedPersonal = resolve; });
    let delayedOnce = false;
    await context.route('**/api/tournament-chronicles?*', async route => {
        const requestUrl = new URL(route.request().url());
        if (!delayedOnce && requestUrl.searchParams.get('view') === 'personal') {
            delayedOnce = true;
            markDelayedPersonalStarted();
            await delayedPersonal;
        }
        await route.continue().catch(() => {});
    });
    await page.evaluate(() => {
        window.CAISSA_AUTH = { isLoaded: true, isSignedIn: true, isGuest: false, userId: 'user-a', whenReady: async () => window.CAISSA_AUTH, getToken: async () => null };
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { ...window.CAISSA_AUTH } }));
    });
    await delayedPersonalStarted;
    await expect(page.getByText('Loading your tournaments…')).toBeVisible();
    await expect(arenaCard).toHaveCount(0);
    await page.evaluate(() => {
        window.CAISSA_AUTH = { isLoaded: true, isSignedIn: true, isGuest: false, userId: null, sessionId: 'unstable-session', whenReady: async () => window.CAISSA_AUTH, getToken: async () => null };
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { ...window.CAISSA_AUTH } }));
    });
    await expect(page.getByText('Sign in to see My Tournaments.')).toBeVisible();
    await expect(arenaCard).toHaveCount(0);
    await page.evaluate(() => {
        window.CAISSA_AUTH.isSignedIn = false;
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { ...window.CAISSA_AUTH } }));
    });
    await context.addCookies([{ name: 'fixture_subject', value: 'bela', url: origin, httpOnly: true, sameSite: 'Strict' }]);
    await page.evaluate(() => {
        window.CAISSA_AUTH = { isLoaded: true, isSignedIn: true, isGuest: false, userId: 'user-b', whenReady: async () => window.CAISSA_AUTH, getToken: async () => null };
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { ...window.CAISSA_AUTH } }));
    });
    await expect(arenaCard).toContainText('Place 2');
    releaseDelayedPersonal();
    await page.waitForTimeout(50);
    await expect(arenaCard).toContainText('Place 2');
    await page.evaluate(() => {
        window.CAISSA_AUTH = { isLoaded: true, isSignedIn: false, isGuest: false, userId: null, whenReady: async () => window.CAISSA_AUTH, getToken: async () => null };
        window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: { ...window.CAISSA_AUTH } }));
    });
    await expect(page.getByText('Sign in to see My Tournaments.')).toBeVisible();
    await expect(arenaCard).toHaveCount(0);
    await context.unroute('**/api/tournament-chronicles?*');

    await context.addCookies([{ name: 'fixture_subject', value: 'ada', url: origin, httpOnly: true, sameSite: 'Strict' }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(arenaCard).toContainText('Place 1');
    await arenaCard.getByRole('link', { name: 'Autumn Arena' }).click();
    await assertArena();
    await page.getByRole('link', { name: 'Back to My Tournaments' }).click();
    await expect(arenaCard).toContainText('Place 1');
    await testAccount('Bela').click();
    await expect(arenaCard).toContainText('Place 2');
    await testAccount('Anonymous').click();
    await expect(page.getByText('Sign in to see My Tournaments.')).toBeVisible();
    await expect(arenaCard).toHaveCount(0);
    await page.getByRole('button', { name: 'Game History', exact: true }).click();
    await expect(page.locator('#openLibraryFromHistory')).toBeVisible();

    await goto('/tournaments/sample-podium');
    await expect(page.getByText('Gold · Ada Knight')).toBeVisible();
    await expect(page.getByText('Silver · Bela Rook')).toBeVisible();
    await expect(page.getByText('Bronze · Cleo Pawn')).toBeVisible();
    await goto('/tournaments/sample-partial');
    await expect(page.getByText('Silver · Bela Rook')).toBeVisible();
    await expect(page.getByText(/Bronze/u)).toHaveCount(0);
    await goto('/tournaments/sample-absent');
    await expect(page.getByText('No podium for this event.')).toBeVisible();
    await goto('/tournaments/daily-cancelled');
    await expect(page.getByRole('status')).toHaveText('Cancelled');
    await goto('/tournaments/daily-pending');
    await expect(page.getByRole('status')).toHaveText('Awaiting certification');
    await goto('/tournaments/history');
    await page.getByRole('searchbox', { name: 'Name', exact: true }).fill('No matching records');
    await page.getByRole('button', { name: 'Filter results' }).click();
    await expect(page.getByText('No tournaments match these filters.')).toBeVisible();
    await assertFits();
    await page.addScriptTag({ path: axePath });
    const violations = await page.evaluate(async () => (await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations
        .map(({ id, nodes }) => ({ id, elements: nodes.map(node => node.target) })));
    assert.deepEqual(violations, []);
    assert.deepEqual(errors, []);
});

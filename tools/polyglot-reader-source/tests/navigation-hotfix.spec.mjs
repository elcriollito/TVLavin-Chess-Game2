import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

const fixtures = resolve('tests/fixtures');
const corpus = resolve('../corpus/fixtures');

async function upload(page, path) {
  await page.goto('/');
  await page.locator('#book-file').setInputFiles(path);
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified', { timeout: 30_000 });
}

test('deterministic highest-weight default, previous and existing-route next', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await expect(page.locator('#selection-note')).toContainText('Automatic highest-weight alternative: d4');
  await expect(page.locator('[data-uci="d2d4"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#next-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
  let state = await page.evaluate(() => window.__caissaStage2.getState());
  expect(state.route[0].uci).toBe('d2d4'); expect(state.route[0].choiceMode).toBe('highest-weight');
  await page.locator('#previous-move').click(); await expect(page.locator('#history-label')).toHaveText('Position 0 / 1');
  await page.locator('#next-move').click(); await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
  state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.route).toHaveLength(1);
});

test('explicit alternative drives Final to the end of that selected variation', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await page.locator('[data-uci="e2e4"]').click();
  await expect(page.locator('#selection-note')).toContainText('User-selected variation: e4');
  await page.locator('#last-move').click();
  await expect.poll(async () => (await page.evaluate(() => window.__caissaStage2.getState())).cursor).toBe(5);
  const state = await page.evaluate(() => window.__caissaStage2.getState());
  expect(state.route.map(item => item.uci)).toEqual(['e2e4','e7e5','g1f3','b8c6','f1b5']);
  await expect(page.locator('#next-move')).toBeDisabled();
});

test('Play changes to Pause and pause freezes the cursor', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await page.locator('[data-uci="e2e4"]').click();
  await page.locator('.advanced-settings summary').click(); await page.locator('#playback-speed').selectOption('400'); await page.locator('.advanced-settings summary').click();
  await page.locator('#play-pause').click();
  await expect(page.locator('#play-pause')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#play-label')).toHaveText('Pause');
  await expect.poll(async () => (await page.evaluate(() => window.__caissaStage2.getState())).cursor).toBeGreaterThanOrEqual(1);
  await page.locator('#play-pause').click();
  const paused = (await page.evaluate(() => window.__caissaStage2.getState())).cursor;
  await page.waitForTimeout(650);
  const after = await page.evaluate(() => window.__caissaStage2.getState());
  expect(after.playing).toBe(false); expect(after.cursor).toBe(paused);
  await expect(page.locator('#play-label')).toHaveText('Play');
});

test('autoplay stops when the book has no continuation', async ({ page }) => {
  await upload(page, resolve(corpus, 'valid_initial_alternatives.bin'));
  await page.locator('.advanced-settings summary').click(); await page.locator('#playback-speed').selectOption('400'); await page.locator('.advanced-settings summary').click(); await page.locator('#play-pause').click();
  await expect(page.locator('#global-status')).toContainText('no more legal book moves', { timeout: 5_000 });
  const state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.cursor).toBe(1); expect(state.playing).toBe(false);
});

test('custom FEN navigation preserves castling, promotion and en passant', async ({ page }) => {
  await upload(page, resolve(corpus, 'valid_special_moves.bin'));
  const cases = [
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1'],
    ['7k/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q'],
    ['k7/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6'],
  ];
  for (const [fen, uci] of cases) {
    await page.locator('#fen-input').fill(fen); await page.locator('#fen-form button').click();
    await expect(page.locator(`[data-uci="${uci}"]`)).toBeVisible(); await page.locator('#next-move').click();
    const state = await page.evaluate(() => window.__caissaStage2.getState());
    expect(state.route[0].uci).toBe(uci); expect(state.cursor).toBe(1); expect(state.rootFen.split(' ').slice(0, 4).join(' ')).toBe(fen.split(' ').slice(0, 4).join(' '));
  }
});

test('changing book during playback stops it and rejects stale position work', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await page.locator('[data-uci="e2e4"]').click(); await page.locator('#play-pause').click();
  await expect.poll(async () => (await page.evaluate(() => window.__caissaStage2.getState())).cursor).toBeGreaterThanOrEqual(1);
  await page.locator('#book-file').setInputFiles(resolve(corpus, 'valid_initial_alternatives.bin'));
  await expect(page.locator('#file-name')).toHaveText('valid_initial_alternatives.bin');
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified');
  const state = await page.evaluate(() => window.__caissaStage2.getState());
  expect(state.file).toBe('valid_initial_alternatives.bin'); expect(state.playing).toBe(false); expect(state.cursor).toBe(0); expect(state.route).toHaveLength(0);
});

test('cycle and depth protections stop Final deterministically', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-cycle.bin'));
  await page.locator('#last-move').click();
  await expect(page.locator('#global-status')).toContainText('cycle');
  let state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.cursor).toBe(3);

  await page.locator('#book-file').setInputFiles(resolve(fixtures, 'navigation-variations.bin'));
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified');
  await page.locator('.advanced-settings summary').click(); await page.locator('#max-depth').fill('2'); await page.locator('.advanced-settings summary').click(); await page.locator('#last-move').click();
  await expect(page.locator('#global-status')).toContainText('2-move depth limit');
  state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.cursor).toBe(2);
});

test('orientation survives navigation and transport buttons are keyboard accessible', async ({ page }) => {
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await page.locator('#flip-board').click();
  await page.locator('#next-move').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
  await page.locator('#previous-move').focus(); await page.keyboard.press('Enter');
  const state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.cursor).toBe(0); expect(state.orientation).toBe('black');
  for (const id of ['first-move','previous-move','play-pause','next-move','last-move','flip-board']) await expect(page.locator(`#${id}`)).toHaveAttribute('aria-label', /.+/);
});

test('mobile toolbar remains touch-sized without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const id of ['first-move','previous-move','play-pause','next-move','last-move','flip-board']) {
    const box = await page.locator(`#${id}`).boundingBox(); expect(box.height, id).toBeGreaterThanOrEqual(44); expect(box.width, id).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: 'artifacts/screenshots/mobile-navigation-390x844.png', fullPage: true });
});

test('desktop navigation screenshot', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'Single deterministic visual capture.');
  await upload(page, resolve(fixtures, 'navigation-variations.bin'));
  await page.screenshot({ path: 'artifacts/screenshots/desktop-navigation-1366x768.png', fullPage: true });
});

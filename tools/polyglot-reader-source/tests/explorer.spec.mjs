import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';

const corpus = resolve('../corpus/fixtures');
const upload = async (page, name) => {
  await page.goto('/');
  await page.locator('#book-file').setInputFiles(resolve(corpus, name));
  await expect(page.locator('#global-status')).toContainText(/Validation|Query ready/, { timeout: 30_000 });
};

test('valid book opens, validates and explores castling', async ({ page }) => {
  await upload(page, 'valid_special_moves.bin');
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified');
  const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  await page.locator('#fen-input').fill(fen); await page.locator('#fen-form button').click();
  const move = page.locator('#move-list button');
  await expect(move).toHaveCount(1); await expect(move).toContainText('O-O'); await expect(move).toContainText('0x0107');
  await move.click(); await page.locator('#next-move').click(); await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
});

test('ordinary e1g1 coordinates are not presented as castling', async ({ page }) => {
  await upload(page, 'valid_special_moves.bin');
  await page.locator('#fen-input').fill('7k/8/8/8/8/8/8/K3R3 w - - 0 1'); await page.locator('#fen-form button').click();
  const move = page.locator('#move-list button'); await expect(move).toContainText('Rg1'); await expect(move).toContainText('0x0106');
});

test('unsorted and damaged files give clear structural diagnostics', async ({ page }) => {
  await upload(page, 'unsorted_keys.bin');
  await page.locator('#tab-validator').click();
  await expect(page.locator('#ordering-status')).toContainText('Unsorted'); await expect(page.locator('#issue-list')).toContainText('KEY_ORDER_DESCENT');
  await expect(page.locator('#empty-state h3')).toContainText('Query blocked');
  await page.locator('#book-file').setInputFiles(resolve(corpus, 'truncated_tail.bin'));
  await expect(page.locator('#issue-list')).toContainText('FILE_SIZE_NOT_MULTIPLE_OF_16');
});

test('file replacement during a large scan releases stale results', async ({ page }) => {
  await page.goto('/');
  await page.locator('#book-file').setInputFiles(resolve(corpus, 'large_sorted_16m.bin'));
  await page.locator('#book-file').setInputFiles(resolve(corpus, 'valid_initial_alternatives.bin'));
  await expect(page.locator('#file-name')).toHaveText('valid_initial_alternatives.bin');
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified', { timeout: 30_000 });
  const state = await page.evaluate(() => window.__caissaStage2.getState()); expect(state.file).toBe('valid_initial_alternatives.bin'); expect(state.structure.fileBytes).toBe(48);
});

test('all 13 Stage 1 corpus files retain their expected structural result', async ({ page }) => {
  const manifest = JSON.parse(await readFile(resolve('../corpus/expected-results.json'), 'utf8'));
  await page.goto('/');
  for (const item of manifest.files) {
    await page.locator('#book-file').setInputFiles(resolve(corpus, item.file));
    await expect(page.locator('#cancel-scan')).toBeHidden({ timeout: 30_000 });
    const state = await page.evaluate(() => window.__caissaStage2.getState());
    const expected = item.expected.structural === 'FAIL' ? 'fail' : (item.expected.issues?.length ? 'warning' : 'pass');
    expect(state.structure.status, item.file).toBe(expected);
  }
});

test('validation can be cancelled without leaving stale busy UI', async ({ page }) => {
  await page.goto('/');
  await page.locator('#book-file').setInputFiles(resolve('artifacts/large-sorted-256m.bin'));
  await expect(page.locator('#cancel-scan')).toBeVisible(); await page.locator('#cancel-scan').click();
  await expect(page.locator('#global-status')).toContainText('cancelled', { timeout: 30_000 });
  await expect(page.locator('#cancel-scan')).toBeHidden();
});

test('Quiet Drag submits one legal move and retains bounded presentation writes', async ({ page }) => {
  await upload(page, 'valid_initial_alternatives.bin');
  const from = await page.locator('.caissa-board__piece[data-square="e2"]').boundingBox();
  const to = await page.locator('.caissa-board__square[data-square="e4"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down(); await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 }); await page.mouse.up();
  await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
  const metrics = await page.evaluate(() => window.__caissaStage2.boardMetrics().renderer.quietDrag);
  expect(metrics.geometryReadsDuringMove).toBe(0); expect(metrics.scheduler.visualWrites).toBeLessThanOrEqual(metrics.pointerMoves);
});

test('validation report downloads as JSON', async ({ page }) => {
  await upload(page, 'valid_special_moves.bin'); await page.locator('#tab-validator').click();
  const downloadEvent = page.waitForEvent('download'); await page.locator('#download-report').click(); const download = await downloadEvent;
  expect(download.suggestedFilename()).toContain('valid_special_moves.bin.validation.json');
});

test('responsive mobile layout has no horizontal overflow and controls remain operable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await upload(page, 'valid_initial_alternatives.bin');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await expect(page.locator('#board-host')).toBeVisible(); await page.locator('#flip-board').click();
  await page.screenshot({ path: 'artifacts/screenshots/mobile-390x844.png', fullPage: true });
});

test('desktop screenshot and automated accessibility scan', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'One deterministic screenshot/a11y capture is sufficient.');
  await upload(page, 'valid_initial_alternatives.bin');
  await page.screenshot({ path: 'artifacts/screenshots/desktop-1366x768.png', fullPage: true });
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(item => ['critical','serious'].includes(item.impact))).toEqual([]);
});

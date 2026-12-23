import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import path from 'node:path';

const fixture = name => path.resolve('tools/corpus/fixtures', name);
const navigationFixture = name => path.resolve('tools/polyglot-reader-source/tests/fixtures', name);
const bookLineFixture = name => path.resolve('tools/polyglot-reader-source/tests/fixtures/book-lines', name);

function rootBranchBook(movePairs) {
  const square = value => (Number(value[1]) - 1) * 8 + value.charCodeAt(0) - 97;
  const moves = movePairs.map(([from, to], index) => ({ raw: square(to) | (square(from) << 6), weight: movePairs.length - index }))
    .sort((left, right) => left.raw - right.raw);
  const buffer = Buffer.alloc(moves.length * 16);
  for (const [index, move] of moves.entries()) {
    const offset = index * 16;
    buffer.writeBigUInt64BE(0x463b96181691fc9cn, offset);
    buffer.writeUInt16BE(move.raw, offset + 8);
    buffer.writeUInt16BE(move.weight, offset + 10);
    buffer.writeUInt32BE(0, offset + 12);
  }
  return buffer;
}

async function openReader(page) {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/tools/polyglot-reader', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#board-host .caissa-board')).toBeVisible();
  return errors;
}

async function upload(page, file) {
  await page.locator('#book-file').setInputFiles(file);
  await expect(page.locator('#global-status')).toContainText(/Query ready|Validation (PASS|WARNING|FAIL)/);
}

test('route, metadata, Worker and initial UI load without relevant errors', async ({ page }) => {
  const errors = await openReader(page);
  await expect(page).toHaveTitle('Free Polyglot BIN Book Reader & Validator | CAISSA Chess');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.caissa-chess.org/tools/polyglot-reader');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByText('Private Browser Tool')).toBeVisible();
  expect(await page.evaluate(() => window.__caissaStage2?.getState().worker)).toBe(true);
  expect(errors).toEqual([]);
});

test('valid book exposes deterministic weighted alternatives and navigation', async ({ page }) => {
  await openReader(page);
  await upload(page, fixture('valid_initial_alternatives.bin'));
  await expect(page.locator('#ordering-status')).toContainText('Sorted');
  await expect(page.locator('#move-list button')).toHaveCount(3);
  await expect(page.locator('#selection-note')).toContainText('Automatic highest-weight alternative: e4 · weight 100');
  await page.locator('#move-list button[data-uci="d2d4"]').click();
  await expect(page.locator('#selection-note')).toContainText('User-selected variation: d4 · weight 50');
  await page.locator('#next-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
  await expect(page.locator('#empty-state h3')).toHaveText('No book moves for this position');
  await expect(page.locator('#empty-state')).not.toContainText('Validating the book');
  expect(await page.evaluate(() => window.__caissaStage2.getState().fen)).toContain(' b ');
  await page.locator('#previous-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 0 / 1');
  await page.locator('#next-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 1 / 1');
});

test('castling, ordinary coordinates, en passant and promotion stay distinct', async ({ page }) => {
  await openReader(page);
  await upload(page, fixture('valid_special_moves.bin'));
  const cases = [
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1g1', 'O-O'],
    ['7k/8/8/8/8/8/8/K3R3 w - - 0 1', 'e1g1', 'Rg1'],
    ['k7/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6', 'exd6'],
    ['7k/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q', 'a8=Q+']
  ];
  for (const [fen, uci, san] of cases) {
    await page.locator('#fen-input').fill(fen);
    await page.locator('#fen-form button').click();
    await expect(page.locator(`#move-list button[data-uci="${uci}"]`)).toContainText(san);
  }
});

test('malformed and unsorted books report structural failures without contextual confusion', async ({ page }) => {
  await openReader(page);
  await upload(page, fixture('truncated_tail.bin'));
  await page.locator('#tab-validator').click();
  await expect(page.locator('#structure-status')).toHaveText('FAIL');
  await expect(page.locator('#issue-list')).toContainText('FILE_SIZE_NOT_MULTIPLE_OF_16');
  await upload(page, fixture('unsorted_keys.bin'));
  await expect(page.locator('#ordering-status')).toContainText('Unsorted');
  await page.locator('#tab-explorer').click();
  await expect(page.locator('#empty-state')).toContainText('Query blocked: the book is unsorted.');
});

test('playback, pause, first, last and file replacement cancel stale work', async ({ page }) => {
  await openReader(page);
  await upload(page, navigationFixture('navigation-variations.bin'));
  await page.locator('#playback-speed').evaluate(element => { element.value = '400'; });
  await page.locator('#play-pause').click();
  await expect(page.locator('#play-pause')).toHaveAttribute('aria-label', 'Pause variation');
  await page.locator('#play-pause').click();
  await expect(page.locator('#play-pause')).toHaveAttribute('aria-label', 'Play variation');
  await page.locator('#last-move').click();
  await expect.poll(() => page.evaluate(() => window.__caissaStage2.getState().cursor)).toBeGreaterThan(1);
  await page.locator('#first-move').click();
  await expect(page.locator('#history-label')).toContainText('Position 0 /');
  await page.locator('#book-file').setInputFiles(fixture('large_sorted_16m.bin'));
  await page.locator('#book-file').setInputFiles(fixture('valid_initial_alternatives.bin'));
  await expect(page.locator('#file-name')).toHaveText('valid_initial_alternatives.bin');
  await expect(page.locator('#record-count')).toHaveText('3');
  await expect(page.locator('#book-line-list button')).toHaveCount(3);
  expect(await page.evaluate(() => window.__caissaStage2.getState().bookLines.every(line => line.plyCount === 1))).toBe(true);
});

test('two source games expose reconstructed Book Lines and line navigation', async ({ page }) => {
  await openReader(page);
  await upload(page, bookLineFixture('two-shared-opening.bin'));
  await expect(page.locator('#book-line-list button')).toHaveCount(2);
  await expect(page.locator('#book-lines')).toContainText(/reconstructed variants/i);
  await expect(page.locator('#book-line-list button').nth(0)).toContainText('e4 e5 Nf3 Nc6 Bb5 a6');
  await expect(page.locator('#book-line-list button').nth(1)).toContainText('e4 e5 Nf3 Nf6 Nxe5 d6');
  await page.locator('#book-line-list button').nth(0).click();
  await expect(page.locator('#book-line-position')).toHaveText('Line 1 / 2');
  await page.locator('#next-line').click();
  await expect(page.locator('#book-line-position')).toHaveText('Line 2 / 2');
  await page.locator('#last-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 6 / 6');
  await page.locator('#previous-move').click();
  await expect(page.locator('#history-label')).toHaveText('Position 5 / 6');
  await page.locator('#previous-line').click();
  await expect(page.locator('#book-line-position')).toHaveText('Line 1 / 2');
  await expect(page.locator('#history-label')).toHaveText('Position 0 / 6');
});

test('distinct openings are both discoverable and autoplay follows the selected line', async ({ page }) => {
  await openReader(page);
  await upload(page, bookLineFixture('two-distinct-openings.bin'));
  await expect(page.locator('#book-line-list button')).toHaveCount(2);
  await page.locator('#book-line-list button').nth(1).click();
  await page.locator('#playback-speed').evaluate(element => { element.value = '400'; });
  await page.locator('#play-pause').click();
  await expect.poll(() => page.evaluate(() => window.__caissaStage2.getState().cursor), { timeout: 5000 }).toBe(6);
  await expect(page.locator('#history-label')).toHaveText('Position 6 / 6');
});

test('initial enumeration is capped at 10 and loads more lines on demand', async ({ page }) => {
  await openReader(page);
  const buffer = rootBranchBook([
    ['a2', 'a3'], ['a2', 'a4'], ['b2', 'b3'], ['b2', 'b4'], ['c2', 'c3'], ['c2', 'c4'],
    ['d2', 'd3'], ['d2', 'd4'], ['e2', 'e3'], ['e2', 'e4'], ['g1', 'f3'],
  ]);
  await page.locator('#book-file').setInputFiles({ name: 'eleven-root-lines.bin', mimeType: 'application/octet-stream', buffer });
  await expect(page.locator('#book-line-list button')).toHaveCount(10);
  await expect(page.locator('#load-more-lines')).toBeVisible();
  await page.locator('#load-more-lines').click();
  await expect(page.locator('#book-line-list button')).toHaveCount(11);
  await expect(page.locator('#load-more-lines')).toBeHidden();
});

test('validation report downloads valid JSON with version 0.2.3', async ({ page }) => {
  await openReader(page);
  await upload(page, fixture('valid_initial_alternatives.bin'));
  await page.locator('#tab-validator').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#download-report').click();
  const download = await downloadPromise;
  const report = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'));
  expect(report.toolVersion).toBe('0.2.3');
  expect(report.structure.status).toBe('pass');
});

test('mobile controls remain reachable without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReader(page);
  await upload(page, fixture('valid_initial_alternatives.bin'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const id of ['first-move', 'previous-move', 'play-pause', 'next-move', 'last-move', 'flip-board']) {
    const box = await page.locator(`#${id}`).boundingBox();
    expect(box.width, id).toBeGreaterThanOrEqual(44);
    expect(box.height, id).toBeGreaterThanOrEqual(44);
  }
  for (const id of ['previous-line', 'next-line']) {
    const box = await page.locator(`#${id}`).boundingBox();
    expect(box.width, id).toBeGreaterThanOrEqual(44);
    expect(box.height, id).toBeGreaterThanOrEqual(44);
  }
});

test('critical and serious Axe findings are absent', async ({ page }) => {
  await openReader(page);
  await upload(page, fixture('valid_initial_alternatives.bin'));
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(item => ['critical', 'serious'].includes(item.impact))).toEqual([]);
});

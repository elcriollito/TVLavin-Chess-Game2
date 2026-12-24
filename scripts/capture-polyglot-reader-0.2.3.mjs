import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = process.env.CAISSA_CAPTURE_URL || 'http://127.0.0.1:8000';
const output = path.resolve(process.argv[2] || 'tools/polyglot-reader-source/artifacts/screenshots');
const fixture = path.resolve('tools/polyglot-reader-source/tests/fixtures/book-lines/two-shared-opening.bin');
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ headless: true });

async function captureReader(name, viewport) {
  const page = await browser.newPage({ viewport });
  await page.goto(`${baseUrl}/tools/polyglot-reader`, { waitUntil: 'domcontentloaded' });
  await page.locator('#book-file').setInputFiles(fixture);
  await page.locator('#book-line-list button').nth(1).waitFor();
  await page.locator('#book-line-list button').nth(1).click();
  await page.locator('#next-move').click();
  await page.locator('#next-move').click();
  await page.locator('#next-move').click();
  await page.locator('#history-label').filter({ hasText: 'Position 3 / 6' }).waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.addStyleTag({ content: '.skip-link,.caissa-global-skip-link{display:none!important}' });
  await page.screenshot({ path: path.join(output, name), fullPage: true });
  await page.close();
}

async function captureCreator(name, viewport) {
  const page = await browser.newPage({ viewport });
  await page.addInitScript(() => localStorage.setItem('caissa_onboarding_completed', 'true'));
  await page.goto(`${baseUrl}/tools/polyglot`, { waitUntil: 'networkidle' });
  await page.locator('.poly-reader-card').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.activeElement?.blur());
  await page.addStyleTag({ content: '.skip-link,.caissa-global-skip-link{display:none!important}' });
  await page.screenshot({ path: path.join(output, name), fullPage: true });
  await page.close();
}

await captureReader('polyglot-reader-0.2.3-desktop.png', { width: 1440, height: 1000 });
await captureReader('polyglot-reader-0.2.3-mobile.png', { width: 390, height: 844 });
await captureCreator('polyglot-creator-reader-card-desktop.png', { width: 1440, height: 1000 });
await captureCreator('polyglot-creator-reader-card-mobile.png', { width: 390, height: 844 });
await browser.close();

console.log(`Captured 4 screenshots in ${output}`);

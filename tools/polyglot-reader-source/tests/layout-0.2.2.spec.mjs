import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resolve } from 'node:path';

const fixture = resolve('tests/fixtures/navigation-variations.bin');

async function openBook(page) {
  await page.goto('/');
  await page.locator('#book-file').setInputFiles(fixture);
  await expect(page.locator('#ordering-status')).toHaveText('Sorted · verified');
}

test('public interface and accessible labels are fully English', async ({ page }) => {
  await openBook(page);
  expect(await page.getAttribute('html', 'lang')).toBe('en');
  const content = await page.evaluate(() => {
    const attributes = [...document.querySelectorAll('*')].flatMap(node => ['aria-label','title','placeholder'].map(name => node.getAttribute(name)).filter(Boolean));
    return `${document.body.innerText}\n${attributes.join('\n')}`;
  });
  expect(content).not.toMatch(/herramienta|seleccionar|movimientos|validación|posición|juegan|girar|anterior|siguiente|final de la variante|cargar|libro actual|alternativa automática|peso|reproducción|cancelar|no verificado/i);
  await expect(page.getByText('Private Browser Tool')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next move' })).toBeVisible();
});

test('upload composition remains intact and both live indicators are inside its bar', async ({ page }) => {
  await openBook(page);
  const importBar = page.locator('.import-bar');
  await expect(importBar.locator('.file-button')).toHaveText('Select BIN');
  await expect(importBar.locator('#file-name')).toHaveText('navigation-variations.bin');
  await expect(importBar.locator('#file-size')).toContainText('9 potential records');
  await expect(importBar.locator('#global-status')).toContainText('Query ready');
  await expect(importBar.locator('#turn-indicator #turn-label')).toHaveText('White to move');
  await expect(importBar.locator('#position-indicator #history-label')).toHaveText('Position 0 / 0');
  await expect(page.locator('.board-toolbar #turn-label')).toHaveCount(0);
  await expect(page.locator('.board-toolbar #history-label')).toHaveCount(0);

  await page.locator('#next-move').click();
  await expect(importBar.locator('#turn-label')).toHaveText('Black to move');
  await expect(importBar.locator('#history-label')).toHaveText('Position 1 / 1');
});

test('speed and depth are hidden until the compact settings control is opened', async ({ page }) => {
  await openBook(page);
  await expect(page.locator('#playback-speed')).not.toBeVisible();
  await expect(page.locator('#max-depth')).not.toBeVisible();
  const settings = page.locator('.advanced-settings summary');
  await expect(settings).toHaveAttribute('aria-label', 'Playback settings');
  await settings.click();
  await expect(page.locator('#playback-speed')).toBeVisible();
  await expect(page.locator('#playback-speed')).toHaveValue('800');
  await expect(page.locator('#max-depth')).toBeVisible();
  await expect(page.locator('#max-depth')).toHaveValue('128');
});

test('final desktop layout and Axe scan', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'One deterministic visual and Axe capture.');
  await openBook(page);
  await page.screenshot({ path: 'artifacts/screenshots/desktop-final-0.2.2-1366x768.png', fullPage: true });
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(item => ['critical','serious'].includes(item.impact))).toEqual([]);
});

test('final mobile layout has visible indicators, transport and Flip Board without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openBook(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await expect(page.locator('#turn-indicator')).toBeVisible();
  await expect(page.locator('#position-indicator')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Flip Board' })).toBeVisible();
  for (const id of ['first-move','previous-move','play-pause','next-move','last-move','flip-board']) {
    const box = await page.locator(`#${id}`).boundingBox();
    expect(box.width, id).toBeGreaterThanOrEqual(44);
    expect(box.height, id).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: 'artifacts/screenshots/mobile-final-0.2.2-390x844.png', fullPage: true });
});

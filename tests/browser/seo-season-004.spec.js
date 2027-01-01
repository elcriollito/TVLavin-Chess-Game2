import { test, expect } from '@playwright/test';
import { load } from 'cheerio';

for (const width of [390, 1440]) {
  test('primary headings survive workspace activation at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    for (const path of ['/insights', '/dos-chess', '/cheater-insight', '/history', '/academy',
      '/yahoo-classic', '/endgame-trainer']) {
      const response = await page.goto(path);
      expect(response.status(), path).toBe(200);
      const $ = load(await response.text());
      const expected = $('h1').text().trim().replace(/\s+/g, ' ');
      expect($('h1').length, path).toBe(1);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(expected);
      await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', 'https://www.caissa-chess.org' + path);
      await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', $('meta[name=robots]').attr('content'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(1);
    }
  });
}

test('trainer keeps its heading in alternate modes and focuses the error state', async ({ page }) => {
  await page.goto('/endgame-trainer?legacy=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Endgame Trainer', exact: true })).toBeVisible();
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await page.goto('/endgame-trainer?trainerV2=1');
  await expect(page.getByRole('heading', { level: 1, name: 'CAISSA Endgame Trainer' })).toBeVisible();
  await page.goto('/endgame-trainer?trainerV2=1&multiMovePilot=1&endgameRun=true');
  await expect(page.getByRole('heading', { level: 1, name: 'We could not load the trainer' })).toBeFocused();
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
});

test('trainer has one accessible heading without JavaScript', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/endgame-trainer');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('CAISSA Endgame Trainer');
    await expect(page.getByText(/requires JavaScript to load the interactive board/)).toBeVisible();
  } finally {
    await context.close();
  }
});

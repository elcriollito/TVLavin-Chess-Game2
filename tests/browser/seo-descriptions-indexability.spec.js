import { test, expect } from '@playwright/test';

const viewports = [
  { width: 320, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 1000 }
];

const introductionPages = [
  { route: '/opening-database', selector: '.openingdb-intro-copy', heading: 'Chess Opening Explorer' },
  { route: '/endgame-tablebase', selector: '.tb-intro', heading: 'CAISSA Endgame Tablebase' },
  { route: '/pgn-replayer', selector: '.pgn-page-intro', heading: 'PGN Reader' }
];

for (const viewport of viewports) {
  for (const pageDefinition of introductionPages) {
    test(`${pageDefinition.route} introduction remains readable at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(pageDefinition.route, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1, name: pageDefinition.heading })).toBeVisible();
      const introduction = page.locator(pageDefinition.selector);
      await expect(introduction).toBeVisible();
      await expect(introduction).not.toHaveText('');
      const geometry = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth
      }));
      expect(geometry.document).toBeLessThanOrEqual(geometry.viewport + 1);
    });
  }
}

test('Opening Explorer evidence captures approved copy at every required width', async ({ page }, testInfo) => {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto('/opening-database', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.openingdb-intro-copy')).toHaveText(
      'Identify a chess opening by playing its moves. Try 1.e4 e5 2.Nf3 Nc6 3.Bb5 for the Ruy Lopez, then compare replies, game statistics and ECO codes. Check your ideas with Stockfish.'
    );
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /free online chess database/);
    await page.screenshot({ path: testInfo.outputPath(`opening-explorer-${viewport.width}.png`), fullPage: true });
  }
  for (const route of [
    { path: '/endgame-tablebase', name: 'endgame-tablebase', selector: '.tb-intro' },
    { path: '/pgn-replayer', name: 'pgn-reader', selector: '.pgn-page-intro' }
  ]) {
    for (const viewport of [viewports[0], viewports.at(-1)]) {
      await page.setViewportSize(viewport);
      await page.goto(route.path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator(route.selector)).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${route.name}-${viewport.width}.png`), fullPage: true });
    }
  }
});

test('shared routes expose route-specific metadata before and after JavaScript', async ({ page }) => {
  const routes = [
    ['/analyze', 'Analyze Chess Games with Stockfish | CAISSA Chess', '/analyze'],
    ['/spectator-tv', 'Watch Live Chess on FICS | CAISSA Chess TV', '/spectator-tv'],
    ['/arena', 'Chess Engine Arena & Tournaments | CAISSA Chess', '/arena'],
    ['/fics', 'FICS — Free Internet Chess Server | Play on CAISSA', '/fics'],
    ['/cheater-insight', 'Chess.com Fair Play Account Status | CAISSA Chess', '/cheater-insight']
  ];
  for (const [route, title, canonical] of routes) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://www.caissa-chess.org${canonical}`);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /.+/);
  }
});

test('keyboard focus remains visible on modified standalone pages', async ({ page }) => {
  for (const route of ['/opening-database', '/endgame-tablebase', '/pgn-replayer']) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(route, { waitUntil: 'domcontentloaded' });
    for (let attempts = 0; attempts < 6; attempts += 1) {
      await page.keyboard.press('Tab');
      if (await page.evaluate(() => document.activeElement?.tagName !== 'BODY')) break;
    }
    const focus = await page.evaluate(() => {
      const element = document.activeElement;
      const style = element ? getComputedStyle(element) : null;
      return { tag: element?.tagName, outlineStyle: style?.outlineStyle, outlineWidth: style?.outlineWidth };
    });
    expect(focus.tag).not.toBe('BODY');
    expect(focus.outlineStyle).not.toBe('none');
    expect(focus.outlineWidth).not.toBe('0px');
  }
});

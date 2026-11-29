import { test, expect } from '@playwright/test';
import { load } from 'cheerio';

const origin = 'https://www.caissa-chess.org';
const aliases = [
  ['/opening-database.html', '/opening-database'],
  ['/opening-database/', '/opening-database'],
  ['/puzzles.html', '/puzzles'],
  ['/online.html', '/online'],
  ['/blog/index.html', '/blog'],
  ['/blog/what-is-a-polyglot-opening-book/index.html', '/blog/what-is-a-polyglot-opening-book']
];

test('public aliases use one permanent hop and preserve tool parameters', async ({ request, baseURL }) => {
  const query = '?fen=8%2F8%2F8%2F8%2F8%2F8%2F4K3%2F7k&source=qa';
  for (const [alias, canonical] of aliases) {
    const first = await request.get(alias + query, { maxRedirects: 0 });
    expect(first.status()).toBe(308);
    const target = new URL(first.headers().location, baseURL);
    expect(target.pathname).toBe(canonical);
    expect([...target.searchParams]).toEqual([...new URLSearchParams(query)]);
    const final = await request.get(target.href, { maxRedirects: 0 });
    expect(final.status()).toBe(200);
    expect(load(await final.text())('link[rel="canonical"]').attr('href')).toBe(origin + canonical);
  }
});

test('ECO rejects unknown codes at HTTP level and opens catalog deep links', async ({ page, request }) => {
  for (const route of ['/eco/ZZZ', '/eco/E99']) {
    const response = await request.get(route, { maxRedirects: 0 });
    expect(response.status()).toBe(404);
  }
  for (const code of ['A40', 'B20', 'C60', 'E57']) {
    const response = await page.goto(`/eco/${code}`, { waitUntil: 'domcontentloaded' });
    expect(response.status()).toBe(200);
    await expect(page.locator('.eco-row.is-selected')).toHaveAttribute('data-code', code);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + '/eco');
  }
});

const playRoutes = [
  ['/play', 'Play Chess Online', '/play'],
  ['/play/games', 'Play Chess Games', '/play'],
  ['/play/bots', 'Play Chess Against Bots', '/play/bots'],
  ['/play/coach', 'Play Chess with Coach', '/play/coach']
];

for (const width of [390, 1440]) {
  test(`Play serves and renders one relevant H1 at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [route, heading, canonical] of playRoutes) {
      const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
      const initial = load(await response.text());
      expect(initial('h1').toArray().map(node => initial(node).text())).toEqual([heading]);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      await expect(page.locator('#playRouteHeading p')).toBeVisible();
      await expect(page.getByRole('heading', { level: 2, name: 'Game board' })).toBeAttached();
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + canonical);
      const board = page.locator('#chessboard .caissa-board');
      await expect(board).toBeVisible();
      if (width === 390) await expect(board).toBeInViewport({ ratio: 0.95 });
    }
  });
}

test('Play updates headings, metadata and history during in-place mode changes', async ({ page }) => {
  await page.goto('/play/bots', { waitUntil: 'domcontentloaded' });
  const tabs = page.locator('.caissa-simplified-shell__modes');
  await tabs.locator('[data-shell-mode="coach"]').click();
  await expect(page).toHaveURL(/\/play\/coach$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Play Chess with Coach');
  await expect(page).toHaveTitle('Play Chess with Coach Guidance | CAISSA Chess');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + '/play/coach');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Play Chess Against Bots');
  await expect(page).toHaveTitle('Play Chess Bots Online | CAISSA Chess');
});

test('shared routes keep server and browser search metadata aligned', async ({ page }) => {
  for (const [route, initialSection] of [['/insights', 'insightsSection'], ['/dos-chess', 'dosChessSection']]) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
    const initial = load(await response.text());
    expect(initial('.content-section.active').toArray().map(node => initial(node).attr('id'))).toEqual([initialSection]);
    await expect(page).toHaveTitle(initial('title').text());
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + route);
    for (const key of ['description', 'robots', 'twitter:title', 'twitter:description']) {
      const selector = `meta[name="${key}"]`;
      await expect(page.locator(selector)).toHaveAttribute('content', initial(selector).attr('content'));
    }
    expect(response.headers()['x-robots-tag']).toBe(initial('meta[name="robots"]').attr('content'));
  }
});

test('Insights explains its sign-in requirement to guests and stays out of the sitemap', async ({ page, request }) => {
  await page.goto('/insights', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1, name: 'Caissa Insight' })).toBeVisible();
  await page.locator('#openInsightModal').click();
  await page.locator('#insightModal [data-tab="local"]').click();
  await page.locator('#insightPgnInput').fill('[White "Guest"]\n[Black "QA"]\n[Result "1-0"]\n\n1. e4 e5 1-0');
  await page.locator('#insightTargetPlayer').fill('Guest');
  await page.locator('#insightAnalyzeBtn').click();
  await expect(page.getByText('CAISSA Insight requires you to sign in.')).toBeVisible();
  await expect(page.locator('#insightCoachBtn')).toBeHidden();
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).not.toContain(`${origin}/insights<`);
  expect(sitemap).toContain(`${origin}/dos-chess<`);
});

test('Play and Downloads localize the new copy in Spanish and Portuguese', async ({ page }) => {
  await page.goto('/play/bots', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.CaissaI18n.setLocale('es'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Juega ajedrez contra bots');
  await page.evaluate(() => window.CaissaI18n.setLocale('pt'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Jogue xadrez contra bots');
  await page.goto('/downloads', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-caissa-i18n="downloads.intro"]')).toContainText('ZIP portátil sem assinatura');
  await page.evaluate(() => window.CaissaI18n.setLocale('es'));
  await expect(page.locator('[data-caissa-i18n="downloads.intro"]')).toContainText('ZIP portable sin firma');
  await expect(page.locator('#book-creator .download-button')).toHaveAttribute('href', /\/v0\.3\.1\/CAISSA-Book-Creator-v0\.3\.1-portable-unsigned-release-candidate\.zip$/);
});

test('standalone social cards describe their own pages and reference a public image', async ({ request }) => {
  for (const route of ['/opening-trainer', '/chess-gym', '/store']) {
    const response = await request.get(route);
    const $ = load(await response.text());
    for (const [key, value] of [
      ['title', $('title').text()],
      ['description', $('meta[name="description"]').attr('content')],
      ['url', origin + route],
      ['image', origin + '/og-image.png']
    ]) {
      expect($(`meta[property="og:${key}"]`).attr('content')).toBe(value);
      expect($(`meta[name="twitter:${key}"]`).attr('content')).toBe(value);
    }
    const alt = $('meta[property="og:image:alt"]').attr('content');
    expect(alt).toBeTruthy();
    expect($('meta[name="twitter:image:alt"]').attr('content')).toBe(alt);
  }
  const image = await request.get('/og-image.png');
  expect(image.headers()['content-type']).toContain('image/png');
});

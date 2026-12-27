import { test, expect } from '@playwright/test';
import { load } from 'cheerio';

const origin = 'https://www.caissa-chess.org';
const robotsSelector = 'meta[name="robots" i]';
const canonicalSelector = 'link[rel="canonical" i]';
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
  ['/play', 'Play Chess Online Against the Computer', '/play'],
  ['/play/games', 'Play Chess Games', '/play'],
  ['/play/bots', 'Play Chess Against the Computer Without Registration', '/play/bots'],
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Play Chess Against the Computer Without Registration');
  await expect(page).toHaveTitle('Play Chess Against the Computer Without Registration | CAISSA');
  await page.goForward();
  await expect(page).toHaveURL(/\/play\/coach$/);
  await expect(page.locator(canonicalSelector)).toHaveAttribute('href', origin + '/play/coach');
});

const webmasterRoutes = [
  ['/play', 'index, follow', 'index, follow'],
  ['/play/coach', 'index, follow', 'index, follow'],
  ['/endgame-tablebase', 'index, follow'],
  ['/gif-maker', 'index, follow'],
  ['/online', 'index, follow', 'index, follow'],
  ['/help', 'index, follow'],
  ['/mentor', 'index, follow'],
  ['/play-online/playchess', 'index, follow'],
  ['/watch/live-blitz', 'index, follow'],
  ['/signin', 'noindex, nofollow'],
  ['/signup', 'noindex, nofollow'],
  ['/play-hub', 'noindex, follow'],
  ['/academy', 'noindex, follow', 'noindex, follow'],
  ['/insights', 'index, follow', 'index, follow']
];

for (const [route, robots, header] of webmasterRoutes) {
  test(`Webmaster metadata survives rendering for ${route}`, async ({ page }) => {
    // The local server serves the physical auth documents. Vercel owns the clean URLs.
    const localAuthDocument = !process.env.PLAYWRIGHT_BASE_URL && ['/signin', '/signup'].includes(route);
    const response = await page.goto(localAuthDocument ? `${route}.html` : route, { waitUntil: 'load' });
    expect(response.status()).toBe(200);
    expect(response.request().redirectedFrom()).toBeNull();
    const initial = load(await response.text());
    expect(initial(robotsSelector).map((_, el) => initial(el).attr('content')).get()).toEqual([robots]);
    expect(initial(canonicalSelector).map((_, el) => initial(el).attr('href')).get()).toEqual([origin + route]);
    const xRobots = response.headers()['x-robots-tag'];
    if (header) expect(xRobots).toBe(header);
    else if (robots.startsWith('index')) expect(xRobots || '').not.toMatch(/\b(?:noindex|nofollow|none)\b/i);

    await expect(page.locator(robotsSelector)).toHaveAttribute('content', robots);
    await expect(page.locator(canonicalSelector)).toHaveAttribute('href', origin + route);
    await expect(page).toHaveTitle(initial('title').text());
    const description = initial('meta[name="description"]').attr('content');
    expect(description).toBeTruthy();
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', description);
    if (['/help', '/play-online/playchess', '/watch/live-blitz', '/insights'].includes(route)) {
      await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', description);
      await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute('content', description);
    }
    if (route !== '/academy') await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
}

test('Coach keeps its own canonical when entered from Play through the mode tab', async ({ page }) => {
  await page.goto('/play', { waitUntil: 'load' });
  await expect(page.locator(canonicalSelector)).toHaveAttribute('href', origin + '/play');
  await page.locator('.caissa-simplified-shell__modes [data-shell-mode="coach"]').click();
  await expect(page).toHaveURL(/\/play\/coach$/);
  await expect(page.locator('[data-caissa-native-coach-panel]')).toBeVisible();
  await expect(page.locator(canonicalSelector)).toHaveAttribute('href', origin + '/play/coach');
  await expect(page.locator(robotsSelector)).toHaveAttribute('content', 'index, follow');
});

test('Home retains a single accessible page heading on desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto('/', { waitUntil: 'load' });
  const initial = load(await response.text());
  expect(initial('h1').text()).toBe('Play chess online, solve puzzles and analyze games');
  expect(initial('h1')).toHaveLength(1);
  expect(initial(robotsSelector)).toHaveLength(1);
  expect(initial(robotsSelector).attr('content')).toBe('index, follow');
  expect(initial(canonicalSelector)).toHaveLength(1);
  expect(initial(canonicalSelector).attr('href')).toBe(origin + '/');
  await expect(page.locator(robotsSelector)).toHaveAttribute('content', 'index, follow');
  await expect(page.locator(canonicalSelector)).toHaveAttribute('href', origin + '/');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Play chess online, solve puzzles and analyze games' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('#mobile-main').getByRole('heading', {
    level: 1, name: 'Play chess online, solve puzzles and analyze games'
  })).toBeVisible();
  await expect(page.locator('[data-mobile-destination="play"]')).toBeVisible();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#mobile-main').getByRole('heading', {
    level: 1, name: 'Play chess online, solve puzzles and analyze games'
  })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('heading', { level: 1, name: 'Play chess online, solve puzzles and analyze games' })).toBeVisible();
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

test('Insights is linked from Help and keeps personal reports gated for guests', async ({ page }) => {
  await page.goto('/help');
  await page.getByText('Where can I get a personal report on my games?').click();
  await page.getByRole('link', { name: 'CAISSA Insights' }).click();
  await expect(page).toHaveURL(/\/insights$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Caissa Insight' })).toBeVisible();
  await page.locator('#openInsightModal').click();
  await page.locator('#insightModal [data-tab="local"]').click();
  await page.locator('#insightPgnInput').fill('[White "Guest"]\n[Black "QA"]\n[Result "1-0"]\n\n1. e4 e5 1-0');
  await page.locator('#insightTargetPlayer').fill('Guest');
  await page.locator('#insightAnalyzeBtn').click();
  await expect(page.getByText('CAISSA Insight requires you to sign in.')).toBeVisible();
  await expect(page.locator('#insightCoachBtn')).toBeHidden();
});

test('sitemap keeps one entry per indexable route and omits intentional exclusions', async ({ page, request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.status()).toBe(200);
  const sitemap = await response.text();
  const urls = await page.evaluate(xml => {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    if (document.querySelector('parsererror') || document.documentElement.namespaceURI !== 'http://www.sitemaps.org/schemas/sitemap/0.9') {
      throw new Error('Invalid sitemap XML');
    }
    return Array.from(document.querySelectorAll('urlset > url > loc'), element => element.textContent);
  }, sitemap);
  expect(urls.length).toBe(new Set(urls).size);
  for (const [route, robots] of webmasterRoutes) {
    expect(urls.includes(origin + route), route).toBe(robots.startsWith('index'));
  }
});

test('Play and Downloads localize the new copy in Spanish and Portuguese', async ({ page }) => {
  await page.goto('/play/bots', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.CaissaI18n.setLocale('es'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Juega al ajedrez contra la computadora sin registrarte');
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

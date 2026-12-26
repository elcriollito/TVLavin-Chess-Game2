import { expect, test } from '@playwright/test';
import { load } from 'cheerio';

const origin = 'https://www.caissa-chess.org';
const routes = {
  '/play': {
    title: 'Play Chess Online Against the Computer | CAISSA Chess',
    description: 'Play chess against computer opponents at your level. Challenge CAISSA bots, practice with coach guidance, and review your moves after each game.',
    heading: 'Play Chess Online Against the Computer',
    intro: 'Play chess against the computer at your level, challenge CAISSA bots, or practice with coach guidance. Choose your time control and review your game when you finish.',
    introSelector: '#playRouteHeading p',
    board: '#chessboard',
    localizedHeadings: ['Juega ajedrez en línea contra la computadora', 'Jogue xadrez online contra o computador']
  },
  '/play-online/playchess': {
    title: 'Play Chess Online Free — No Registration | CAISSA',
    description: 'Play live chess online for free through ChessBase Playchess. Enter as a guest, find an opponent, and start playing in your browser without registration.',
    heading: 'Play Chess Online Free on Playchess',
    intro: 'Play live chess through ChessBase Playchess directly from CAISSA. Enter as a guest without registration and find an opponent on the Playchess network.',
    introSelector: '.playchess-heading p',
    board: '.playchess-embed-shell iframe',
    localizedHeadings: ['Juega ajedrez gratis en línea en Playchess', 'Jogue xadrez online grátis no Playchess']
  },
  '/online': {
    title: 'Free Online Chess & Tournaments | CAISSA Chess',
    description: 'Play free online chess with other players on CAISSA. Sign in to create community tournaments, challenge opponents, and join official CAISSA events.',
    heading: 'Free Online Chess & Tournaments',
    intro: 'Sign in to play free online chess with other CAISSA players, browse open Daily challenges, and take part in tournaments. Create a community tournament or join an official CAISSA event when one is open.',
    introSelector: '.online-route-heading p',
    board: '#online-board'
  },
  '/fics': {
    title: 'FICS — Free Internet Chess Server | Play on CAISSA',
    description: 'Experience the Free Internet Chess Server through CAISSA. Play as a guest or registered player, find opponents, and watch games on the CAISSA board.',
    heading: 'Play on the Free Internet Chess Server',
    intro: 'Connect to FICS through CAISSA and experience the Free Internet Chess Server on our chess board. Play as a guest or registered user, find opponents, and observe live games.',
    introSelector: '#ficsSection .fics-subtitle',
    board: '#ficsBoardContainer',
    localizedHeadings: ['Juega en Free Internet Chess Server', 'Jogue no Free Internet Chess Server']
  }
};

function metadata(path, { title, description }) {
  return [
    ['link[rel="canonical"]', 'href', origin + path],
    ['meta[name="robots"]', 'content', 'index, follow'],
    ['meta[name="description"]', 'content', description],
    ['meta[property="og:title"]', 'content', title],
    ['meta[property="og:description"]', 'content', description],
    ['meta[property="og:url"]', 'content', origin + path],
    ['meta[property="og:image"]', 'content', origin + '/og-image.png'],
    ['meta[name="twitter:card"]', 'content', 'summary_large_image'],
    ['meta[name="twitter:title"]', 'content', title],
    ['meta[name="twitter:description"]', 'content', description],
    ['meta[name="twitter:url"]', 'content', origin + path],
    ['meta[name="twitter:image"]', 'content', origin + '/og-image.png']
  ];
}

async function expectRenderedRoute(page, path) {
  const route = routes[path];
  await expect(page).toHaveTitle(route.title);
  for (const [selector, attribute, value] of metadata(path, route)) {
    await expect(page.locator(selector)).toHaveAttribute(attribute, value);
  }
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText(route.heading);
  await expect(heading).toBeVisible();
  await expect(page.locator(route.introSelector)).toHaveText(route.intro);
  await expect(page.locator(route.introSelector)).toBeVisible();
}

for (const [path, route] of Object.entries(routes)) {
  test(`${path} serves the full search intent before JavaScript`, async ({ browser, request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    const robots = response.headers()['x-robots-tag'];
    if (path !== '/play-online/playchess') expect(robots).toBe('index, follow');
    else expect(robots ?? '').not.toMatch(/\b(?:noindex|nofollow|none)\b/i);
    const $ = load(await response.text());
    expect($('title').map((_, node) => $(node).text()).get()).toEqual([route.title]);
    for (const [selector, attribute, value] of metadata(path, route)) {
      expect($(selector).map((_, node) => $(node).attr(attribute)).get(), selector).toEqual([value]);
    }
    // FICS shares a document with other inactive sections.
    const headings = path === '/fics' ? $('.content-section.active h1') : $('h1');
    expect(headings.map((_, node) => $(node).text().trim()).get()).toEqual([route.heading]);
    expect($(route.introSelector).text()).toBe(route.intro);
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.goto(response.url(), { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: route.heading, level: 1 })).toBeVisible();
      await expect(page.locator(route.introSelector)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  for (const [device, viewport] of Object.entries({
    desktop: { width: 1440, height: 900 },
    mobile: { width: 390, height: 844 }
  })) {
    test(`${path} renders on ${device}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expectRenderedRoute(page, path);
      await expect(page.locator(route.board)).toBeVisible();
      if (path === '/online') {
        await expect(page.locator(route.board)).toBeInViewport({ ratio: 0.98 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
      if (testInfo.project.name === 'chromium') {
        if (path === '/play-online/playchess') {
          await expect(page.frameLocator(route.board).getByRole('button', { name: 'More', exact: true })).toBeVisible({ timeout: 20_000 });
        }
        const slug = path.split('/').at(-1);
        await page.screenshot({ path: testInfo.outputPath(`${slug}-${device}.png`), animations: 'disabled' });
      }
    });
  }

  if (route.localizedHeadings) {
    test(`${path} retains the new copy when switching ES, PT and EN`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      for (const [index, locale] of ['es', 'pt'].entries()) {
        await page.evaluate(language => window.CaissaI18n.setLocale(language), locale);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(route.localizedHeadings[index]);
        await expect(page.locator(route.introSelector)).not.toHaveText(route.intro);
        await expect(page.locator(route.introSelector)).not.toBeEmpty();
        await expect(page).toHaveTitle(route.title);
      }
      await page.evaluate(() => window.CaissaI18n.setLocale('en'));
      await expectRenderedRoute(page, path);
    });
  }
}

test('internal links and history retain the route-specific metadata', async ({ page }) => {
  await page.goto('/play', { waitUntil: 'domcontentloaded' });
  await expectRenderedRoute(page, '/play');
  await page.locator('#mainNav [href="/fics"]').click();
  await expectRenderedRoute(page, '/fics');
  await page.locator('#mainNav [href="/play-online/playchess"]').click();
  await expectRenderedRoute(page, '/play-online/playchess');
  await page.locator('.playchess-banner [href="/online"]').click();
  await expectRenderedRoute(page, '/online');
  for (const path of ['/play-online/playchess', '/fics', '/play']) {
    await page.goBack({ waitUntil: 'domcontentloaded' });
    await expectRenderedRoute(page, path);
  }
  for (const path of ['/fics', '/play-online/playchess', '/online']) {
    await page.goForward({ waitUntil: 'domcontentloaded' });
    await expectRenderedRoute(page, path);
  }
});

test('Play restores the computer metadata after in-place mode navigation', async ({ page }) => {
  await page.goto('/play', { waitUntil: 'domcontentloaded' });
  for (const [mode, title] of [
    ['bots', 'Play Chess Against the Computer Without Registration | CAISSA'],
    ['coach', 'Play Chess with Coach Guidance | CAISSA Chess']
  ]) {
    const path = `/play/${mode}`;
    await page.locator(`.caissa-simplified-shell__modes [data-shell-mode="${mode}"]`).click();
    await expect(page).toHaveTitle(title);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + path);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
    await page.goBack();
    await expectRenderedRoute(page, '/play');
    await page.goForward();
    await expect(page).toHaveTitle(title);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + path);
    await page.goBack();
    await expectRenderedRoute(page, '/play');
  }
});

test('all four canonical URLs occur once in the served sitemap', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.ok()).toBeTruthy();
  const $ = load(await response.text(), { xml: true });
  const locations = $('url > loc').map((_, node) => $(node).text()).get();
  for (const path of Object.keys(routes)) {
    expect(locations.filter(url => url === origin + path)).toHaveLength(1);
  }
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'cheerio';
import classicMiddleware, { config as middlewareConfig } from '../middleware.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const production = 'https://www.caissa-chess.org';
const canonical = `${production}/yahoo-classic`;
const title = 'Yahoo Chess Alternative — Classic Online Chess Rooms | CAISSA';
const description = 'Enter CAISSA Classic, an independent Yahoo Chess-inspired experience with social rooms, visible tables, challenges, spectating and a retro chess atmosphere.';

test('standalone CAISSA Classic initial HTML has unique route metadata', () => {
  const $ = load(read('yahoo-classic.html'));
  assert.equal($('title').length, 1);
  assert.equal($('title').text(), title);
  assert.equal($('meta[name="title"]').attr('content'), title);
  assert.equal($('meta[name="description"]').attr('content'), description);
  assert.equal($('link[rel="canonical"]').length, 1);
  assert.equal($('link[rel="canonical"]').attr('href'), canonical);
  assert.equal($('meta[property="og:url"]').attr('content'), canonical);
  assert.equal($('meta[property="og:title"]').attr('content'), title);
  assert.equal($('meta[name="twitter:url"]').attr('content'), canonical);
  assert.equal($('meta[name="twitter:title"]').attr('content'), title);
  assert.match($('meta[property="og:image"]').attr('content'), /^https:\/\/www\.caissa-chess\.org\//);
});

test('standalone route exposes useful semantics and preserves the application', () => {
  const $ = load(read('yahoo-classic.html'));
  assert.equal($('.yc-landing-intro h1').length, 1);
  assert.equal($('.yc-landing-intro h1').text().trim(), 'CAISSA Classic — A Yahoo Chess-Inspired Online Lobby');
  assert.match($('.yc-landing-intro').text(), /independent online chess experience/);
  assert.match($('.yc-landing-disclaimer').text(), /not affiliated with, sponsored by, or endorsed by Yahoo/);
  assert.equal($('a[href="/blog/yahoo-chess-spirit-caissa-classic"]').length, 1);
  assert.equal($('a[href="/about"]').length >= 1, true);
  assert.equal($('a[href="/blog"]').length >= 1, true);
  assert.equal($('#yahooClassicSection').length, 1);
  assert.equal($('#ycCreateTableToggle').length, 1);
  assert.equal($('#ycActivityFeed').length, 1);
  assert.equal($('.yc-rating-legend').length, 1);
  assert.equal($('.yc-tab[data-room="CAISSA Lobby"]').length, 1);
});

test('route schemas parse and agree with visible metadata', () => {
  const $ = load(read('yahoo-classic.html'));
  const schemas = $('script[type="application/ld+json"]').toArray().map(node => JSON.parse($(node).text()));
  assert.deepEqual(schemas.map(schema => schema['@type']), ['WebPage', 'BreadcrumbList']);
  assert.equal(schemas[0].name, title);
  assert.equal(schemas[0].description, description);
  assert.equal(schemas[0].url, canonical);
  assert.equal(schemas[1].itemListElement.at(-1).item, canonical);
});

test('homepage metadata remains unchanged and distinct', () => {
  const home = load(read('home.html'));
  const classic = load(read('yahoo-classic.html'));
  assert.equal(home('title').text(), 'Play Chess Online, Solve Puzzles & Analyze Games | CAISSA Chess');
  assert.equal(home('link[rel="canonical"]').attr('href'), `${production}/`);
  assert.notEqual(home('title').text(), classic('title').text());
  assert.notEqual(home('meta[name="description"]').attr('content'), classic('meta[name="description"]').attr('content'));
});

test('canonical route and legacy query state consolidate without sitemap duplication', () => {
  const sitemap = read('public/sitemap.xml');
  const vercel = JSON.parse(read('vercel.json'));
  const server = read('server.js');
  assert.equal((sitemap.match(new RegExp(`<loc>${canonical}</loc>`, 'g')) || []).length, 1);
  assert.ok(!sitemap.includes(`${canonical}/`));
  assert.ok(!sitemap.includes('?section=yahooClassic'));
  assert.ok(vercel.rewrites.some(rule => rule.source === '/yahoo-classic' && rule.destination === '/yahoo-classic.html'));
  const middleware = read('middleware.js');
  // Check the complete edge routing contract, including private and metadata paths.
  assert.deepEqual(middlewareConfig.matcher, [
    '/', '/lichess', '/play-hub', '/llms.txt', '/analyze', '/gif-maker', '/about',
    '/tools/polyglot', '/tools/polyglot-reader', '/scanner', '/pgn-replayer', '/endgame-tablebase',
    '/llms-full.txt', '/.well-known/agent.json', '/index.md', '/sitemap.xml', '/public/sitemap.xml',
    '/api/endgame/private-run-availability', '/play', '/play/:path*',
    '/play/beta/:path*', '/api/play-beta/:path*', '/play-v2(.*)', '/beta/:path*',
    '/scanner/beta/:path*', '/api/_private/:path*'
  ]);
  assert.match(middleware, /searchParams\.get\('section'\) === 'yahooClassic'/);
  assert.match(server, /searchParams\.get\('section'\) === 'yahooClassic'/);
  assert.match(server, /pathname === '\/yahoo-classic'[\s\S]*filePath = '\.\/yahoo-classic\.html'/);
});

test('legacy query redirect returns a clean permanent canonical location', () => {
  const response = classicMiddleware(new Request(`${production}/?section=yahooClassic`));
  assert.equal(response.status, 308);
  assert.equal(response.headers.get('location'), canonical);
});

test('routing middleware ignores every unrelated homepage state', () => {
  for (const section of ['play', 'fics', 'analyze', 'arena']) {
    const response = classicMiddleware(new Request(`${production}/?section=${section}`));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('location'), null);
    assert.equal(response.headers.get('x-middleware-rewrite'), `${production}/home.html?section=${section}`);
  }
});

test('public copy makes no prohibited affiliation claim', () => {
  const text = load(read('yahoo-classic.html'))('#yahooClassicSection').text().replace(/\s+/g, ' ');
  for (const claim of [
    'official Yahoo Chess',
    'Yahoo Chess has returned',
    'authorized successor',
    'Yahoo partnership',
    'Yahoo-owned',
    'exact clone',
    'official recreation'
  ]) assert.ok(!text.includes(claim), claim);
});

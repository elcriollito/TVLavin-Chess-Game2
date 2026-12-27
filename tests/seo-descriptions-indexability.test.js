import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { load } from 'cheerio';
import { applyLegacyRouteMetadata, LEGACY_ROUTE_METADATA } from '../api/_lib/legacy-route-metadata.js';
import { applyPlayRouteMetadata, PLAY_ROUTE_METADATA } from '../api/_lib/play-route-metadata.js';

const root = path.resolve(import.meta.dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const origin = 'https://www.caissa-chess.org';

function metadata(html) {
  const $ = load(html);
  return {
    title: $('title').text(), description: $('meta[name="description"]').attr('content'),
    robots: $('meta[name="robots"]').attr('content'), canonical: $('link[rel="canonical"]').attr('href'),
    ogTitle: $('meta[property="og:title"]').attr('content'),
    twitterCard: $('meta[name="twitter:card"]').attr('content')
  };
}

test('released standalone tools expose indexable, route-specific initial metadata', () => {
  const routes = new Map([
    ['puzzles.html', '/puzzles'], ['endgame-tablebase.html', '/endgame-tablebase'],
    ['gif-maker.html', '/gif-maker'], ['online.html', '/online'],
    ['endgame-library.html', '/endgame-library'], ['mentor.html', '/mentor']
  ]);
  for (const [file, route] of routes) {
    const page = metadata(read(file));
    assert.match(page.robots, /index/);
    assert.doesNotMatch(page.robots, /noindex/);
    assert.equal(page.canonical, `${origin}${route}`);
    assert.ok(page.description.length >= 80, `${route} description is too short`);
    assert.equal(page.ogTitle, page.title);
    assert.equal(page.twitterCard, 'summary_large_image');
  }
});

test('mobile Play Hub remains a crawlable-link utility without becoming an indexed landing page', () => {
  const page = metadata(read('play-hub.html'));
  assert.equal(page.robots, 'noindex, follow');
  assert.equal(page.canonical, `${origin}/play-hub`);
  assert.ok(page.description.length >= 80);
});

test('shared application routes receive specific initial metadata and honest indexability', () => {
  const shell = read('index.html');
  const seen = new Set();
  for (const [route, expected] of Object.entries(LEGACY_ROUTE_METADATA)) {
    const page = metadata(applyLegacyRouteMetadata(shell, route));
    assert.equal(page.title, expected.title);
    assert.equal(page.description, expected.description);
    assert.equal(page.robots, expected.robots);
    assert.equal(page.canonical, `${origin}${route}`);
    assert.equal(seen.has(page.title), false, `duplicate title for ${route}`);
    seen.add(page.title);
  }
  assert.match(LEGACY_ROUTE_METADATA['/academy'].robots, /noindex/);
  assert.match(LEGACY_ROUTE_METADATA['/history'].robots, /noindex/);
  assert.equal(LEGACY_ROUTE_METADATA['/insights'].robots, 'index, follow');
  assert.match(LEGACY_ROUTE_METADATA['/cheater-insight'].description, /do not prove cheating/i);
});

test('Bots and Coach are distinct public search pages while Games consolidates on Play', () => {
  const source = read('play-v2-public-beta.html');
  for (const route of ['/play', '/play/bots', '/play/coach']) {
    const page = metadata(applyPlayRouteMetadata(source, route));
    assert.equal(page.title, PLAY_ROUTE_METADATA[route].title);
    assert.equal(page.description, PLAY_ROUTE_METADATA[route].description);
    assert.equal(page.canonical, `${origin}${route}`);
  }
  assert.equal(metadata(applyPlayRouteMetadata(source, '/play/games')).canonical, `${origin}/play`);
});

test('sitemap contains only indexable canonical routes covered by this change', () => {
  const sitemap = read('public/sitemap.xml');
  for (const route of ['/puzzles', '/endgame-tablebase', '/gif-maker', '/online', '/analyze', '/spectator-tv',
    '/arena', '/fics', '/cheater-insight', '/play/bots', '/play/coach', '/endgame-library', '/mentor', '/insights']) {
    assert.match(sitemap, new RegExp(`<loc>${origin.replaceAll('.', '\\.')}${route.replaceAll('/', '\\/')}<\\/loc>`), route);
  }
  for (const route of ['/academy', '/history', '/play-hub']) assert.equal(sitemap.includes(`<loc>${origin}${route}</loc>`), false, route);
});

test('hosting routes shared shells through the metadata renderer and removes article index aliases', () => {
  const vercel = JSON.parse(read('vercel.json'));
  for (const route of Object.keys(LEGACY_ROUTE_METADATA)) {
    const rewrite = vercel.rewrites.find(item => item.source === route);
    assert.equal(rewrite?.destination, `/api/legacy-shell?route=${route.slice(1)}`);
  }
  for (const route of ['/signin', '/signup']) {
    assert.equal(vercel.rewrites.find(item => item.source === route)?.destination, `${route}.html`);
    assert.equal(metadata(read(`${route.slice(1)}.html`)).robots, 'noindex, nofollow');
  }
  assert.deepEqual(vercel.redirects.find(item => item.source === '/blog/:slug/index.html'), {
    source: '/blog/:slug/index.html', destination: '/blog/:slug', permanent: true
  });
});

test('approved Opening Explorer copy ships in HTML and every supported locale', () => {
  const html = read('opening-database.html');
  assert.match(html, /<h1[^>]*>Chess Opening Explorer<\/h1>/);
  const approved = 'Identify a chess opening by playing its moves. Try 1.e4 e5 2.Nf3 Nc6 3.Bb5 for the Ruy Lopez, then compare replies, game statistics and ECO codes. Check your ideas with Stockfish.';
  assert.equal(load(html)('.openingdb-intro-copy').text(), approved);
  assert.ok(read('js/caissa-i18n.js').includes(approved));
  const page = metadata(html);
  for (const phrase of ['free online chess database', 'chess opening explorer', 'study chess openings']) {
    assert.match(page.description.toLowerCase(), new RegExp(phrase));
  }
  const catalog = read('js/caissa-i18n.js');
  assert.match(catalog, /Explorador de aperturas de ajedrez/);
  assert.match(catalog, /Explorador de aberturas de xadrez/);
});

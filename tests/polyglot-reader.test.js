import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { load } from 'cheerio';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Reader route publishes complete English SEO metadata and one H1', () => {
  const page = load(read('polyglot-reader.html'));
  assert.equal(page('html').attr('lang'), 'en');
  assert.equal(page('h1').length, 1);
  assert.equal(page('title').text(), 'Free Polyglot BIN Book Reader & Validator | CAISSA Chess');
  assert.equal(page('meta[name="description"]').attr('content'), 'Open, validate and explore Polyglot BIN chess opening books online. Replay moves, inspect weights and browse variations privately with CAISSA Chess.');
  assert.equal(page('meta[name="robots"]').attr('content'), 'index, follow');
  assert.equal(page('link[rel="canonical"]').attr('href'), 'https://www.caissa-chess.org/tools/polyglot-reader');
  assert.equal(page('meta[property="og:url"]').attr('content'), 'https://www.caissa-chess.org/tools/polyglot-reader');
  assert.equal(page('meta[name="twitter:card"]').attr('content'), 'summary_large_image');
  const structured = JSON.parse(page('script[type="application/ld+json"]').text());
  assert.equal(structured['@type'], 'SoftwareApplication');
  assert.equal(structured.softwareVersion, '0.2.3');
  assert.equal(structured.isAccessibleForFree, true);
  assert.equal(page('script[type="module"]').attr('src'), '/js/polyglot-reader/polyglot-reader.js?v=0.2.3');
  assert.equal(page('[aria-label="Views"]').length, 1);
  assert.doesNotMatch(page('body').text(), /Local Prototype|Etapa|Herramienta privada/i);
});

test('routing, sitemap and internal discovery links own the canonical Reader URL', () => {
  const vercel = JSON.parse(read('vercel.json'));
  assert.deepEqual(vercel.rewrites.find(rule => rule.source === '/tools/polyglot-reader'), {
    source: '/tools/polyglot-reader', destination: '/polyglot-reader.html'
  });
  assert.match(read('server.js'), /pathname === '\/tools\/polyglot-reader'[\s\S]*?polyglot-reader\.html/);
  assert.equal((read('public/sitemap.xml').match(/https:\/\/www\.caissa-chess\.org\/tools\/polyglot-reader/g) || []).length, 1);
  for (const path of ['polyglot.html', 'downloads.html', 'help.html']) {
    assert.match(read(path), /href="\/tools\/polyglot-reader"/, `${path} does not link to Reader`);
  }
  const creator = load(read('polyglot.html'));
  assert.equal(creator('.poly-reader-card a[href="/tools/polyglot-reader"]').length, 1);
  assert.equal(creator('.poly-related a[href="/tools/polyglot-reader"]').length, 0);
  assert.match(read('js/caissa-primary-navigation.js'), /id: 'polyglot-reader'[\s\S]*?route: '\/tools\/polyglot-reader'/);
});

test('public bundle is the reviewed independent build and keeps CSP Worker support', () => {
  assert.equal(read('js/polyglot-reader/polyglot-reader.js'), read('tools/polyglot-reader-source/dist/polyglot-reader.js'));
  assert.equal(read('js/polyglot-reader/polyglot-reader-worker.js'), read('tools/polyglot-reader-source/dist/polyglot-reader-worker.js'));
  assert.equal(read('css/polyglot-reader.css'), read('tools/polyglot-reader-source/dist/polyglot-reader.css'));
  const independent = [
    'tools/polyglot-reader-source/src/core/fen-zobrist.js',
    'tools/polyglot-reader-source/src/core/record-codec.js',
    'tools/polyglot-reader-source/src/polyglot-worker.js'
  ].map(read).join('\n');
  assert.doesNotMatch(independent, /polyglot-core\.js|api\/_lib\/polyglot-builder|TVLavin-Chess-Game2/i);
  assert.match(read('tools/polyglot-reader-source/src/polyglot-worker.js'), /toolVersion: '0\.2\.3'/);
  assert.doesNotMatch(read('tools/polyglot-reader-source/src/app.js'), /innerHTML\s*=/);
  assert.match(read('vercel.json'), /worker-src 'self' blob:/);
  assert.doesNotMatch(read('js/polyglot-reader/polyglot-reader.js'), /data:text\/javascript/);
});

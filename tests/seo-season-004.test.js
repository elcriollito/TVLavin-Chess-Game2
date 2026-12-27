import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'cheerio';
import { applyLegacyRouteMetadata, LEGACY_ROUTE_METADATA } from '../api/_lib/legacy-route-metadata.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const shell = read('index.html');

for (const [route, section] of Object.entries({
  '/insights': 'insightsSection', '/dos-chess': 'dosChessSection',
  '/cheater-insight': 'cheater-insightSection', '/academy': 'academySection', '/history': 'historySection'
})) {
  test(route + ' serves its own active section and one primary document heading', () => {
    const $ = load(applyLegacyRouteMetadata(shell, route));
    assert.deepEqual($('.content-section.active').toArray().map(el => el.attribs.id), [section]);
    assert.equal($('h1').length, 1);
    assert.equal($('.content-section.active h1').length, 1);
    assert.ok($('h1').text().trim());
    assert.equal($('meta[name="robots"]').attr('content'), LEGACY_ROUTE_METADATA[route].robots);
    assert.equal($('[data-workspace-guide]').length, 0);
    if (route === '/cheater-insight') assert.ok($('#cheater-insightSection').hasClass('cheater-insight-section'));
  });
}

test('Classic keeps its lobby heading while secondary panels stay labelled', () => {
  const $ = load(read('yahoo-classic.html'));
  assert.equal($('h1').length, 1);
  assert.equal($('#yahooClassicSection h1').length, 1);
  assert.equal($('h2#caissaLibraryConstructionTitle').length, 1);
  assert.equal($('h2#cheaterInsightTitle').length, 1);
});

test('Trainer declares one canonical H1 with labelled fallback states', () => {
  const $ = load(read('endgame-trainer.html'));
  assert.equal($('h1').length, 1);
  assert.equal($('h1#egt-title').text(), 'CAISSA Endgame Trainer');
  for (const id of ['trainer-bootstrap-title', 'trainer-load-error-title', 'endgame-v2-title']) {
    assert.equal($('#' + id).attr('aria-level'), '1');
    assert.equal($('[aria-labelledby="' + id + '"]').length, 1);
  }
  assert.equal($('#trainer-load-error-title').attr('tabindex'), '-1');
});

test('private routes stay out of the sitemap with explicit indexing controls', () => {
  const config = JSON.parse(read('vercel.json'));
  const urls = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]));
  assert.ok(urls.every(u => u.origin === 'https://www.caissa-chess.org' && !u.search && !u.hash));
  for (const url of urls) {
    assert.doesNotMatch(url.pathname, /^\/(?:api|beta|signin|signup|academy|history|play-hub|scanner\/(?:beta|feedback-review))(?:\/|$)/);
  }
  for (const path of ['signin', 'signup']) {
    const $ = load(read(path + '.html'));
    assert.equal($('meta[name="robots"]').attr('content'), 'noindex, nofollow');
  }
  for (const source of ['/beta/:path*', '/scanner/beta/:path*', '/scanner/feedback-review/:path*', '/api/lichess/:path*']) {
    const rule = config.headers.find(h => h.source === source);
    assert.match(rule.headers.find(h => h.key.toLowerCase() === 'x-robots-tag').value, /\bnoindex\b/);
  }
});

test('trainer boot and icons are independent from external CDNs', () => {
  const $ = load(read('endgame-trainer.html'));
  const config = JSON.parse($('script[type="importmap"]').text());
  const chess = '/assets/vendor/chess.js/chess-1.4.0.esm.js';
  const icons = '/assets/vendor/font-awesome/css/all-6.4.0.min.css';
  assert.equal(config.imports['chess.js'], chess);
  assert.equal($('link[rel="stylesheet"]').toArray().filter(x => x.attribs.href === icons).length, 1);
  for (const path of [chess, icons]) {
    assert.ok(read(path.slice(1)).length > 0);
    assert.ok(read('.vercelignore').split(/\r?\n/).includes('!' + path));
  }
});

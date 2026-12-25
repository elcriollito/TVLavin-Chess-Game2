import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {homeTextResponse} from '../api/_lib/lichess-presentation.js';
import {applyLegacyRouteMetadata} from '../api/_lib/legacy-route-metadata.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const origin = 'https://www.caissa-chess.org';
for (const path of ['blog/free-chess-analysis-tools-beginners/index.html','polyglot-reader.html']) {
  test('Visible FAQ and breadcrumbs match structured data on ' + path, () => {
    const html = read(path);
    const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    const faq = data.filter(item => item['@type'] === 'FAQPage');
    assert.equal(faq.length, 1);
    const pairs = [...html.matchAll(/<details><summary>(.*?)<\/summary><p>(.*?)<\/p><\/details>/g)].map(m => m.slice(1));
    assert.equal(pairs.length, 4);
    assert.deepEqual(pairs, faq[0].mainEntity.map(q => [q.name, q.acceptedAnswer.text]));
    const crumbs = data.find(x => x['@type'] === 'BreadcrumbList').itemListElement;
    assert.ok(html.includes('rel="canonical" href="' + crumbs.at(-1).item + '"'));
    if (path.startsWith('blog/')) {
      for (const [,answer] of pairs) {
        const count = answer.split(/\s+/).length;
        assert.ok(count >= 40 && count <= 60, String(count));
      }
      assert.equal(html.match(/<th scope="row">/g).length, 3);
      assert.equal(html.match(/<th scope="col">/g).length, 4);
    } else assert.ok(data.some(x => x['@type'] === 'SoftwareApplication'));
  });
}

test('Homepage Markdown can be cached without caching query parameters', () => {
  const get = path => homeTextResponse('GET', new URL(path, origin), 'text/markdown');
  assert.equal(get('/').headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=3600');
  assert.equal(get('/').headers.get('vary'), 'Accept');
  assert.match(get('/?action=help').headers.get('cache-control'), /no-store/);
  assert.equal(homeTextResponse('GET', new URL(origin), 'text/html'), undefined);
});

test('Chess TV heading belongs to the broadcast, without a second H1', () => {
  const html = applyLegacyRouteMetadata(read('index.html'), '/spectator-tv');
  assert.equal(html.match(/<h1\b/g).length, 1);
  assert.match(html, /<h1 class="spectator-title">.*Watch Live Chess on FICS<\/h1>/);
});

test('Tutorials and endgames are reachable from the right destinations', () => {
  const slug = '/blog/pgn-to-chess-gif';
  assert.ok(read('gif-maker.html').includes('href="' + slug + '"'));
  assert.ok(read('public/sitemap.xml').includes(origin + slug + '</loc>'));
  assert.ok(read('blog/caissa-scanner-image-to-chess-analysis/index.html').includes('FEN Text'));
  assert.match(read('endgame-tablebase.html'), /Lucena[\s\S]*Philidor/);
});

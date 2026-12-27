import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyLegacyRouteMetadata } from '../api/_lib/legacy-route-metadata.js';
import { homeTextResponse, lichessPresentationResponse } from '../api/_lib/lichess-presentation.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const origin = 'https://www.caissa-chess.org';
const tools = ['/analyze', '/gif-maker', '/about', '/tools/polyglot', '/tools/polyglot-reader', '/scanner', '/pgn-replayer', '/endgame-tablebase'];

for (const [route, section] of Object.entries({analyze:'analyze', arena:'arena', fics:'fics', 'spectator-tv':'spectator'})) {
  test('One primary workspace on /' + route, () => {
    const html = applyLegacyRouteMetadata(read('index.html'), '/' + route);
    assert.equal(html.match(/<h1\b/g)?.length, 1);
    assert.equal(html.match(/<main\b/g)?.length, 1);
    assert.equal(html.match(/<\/main>/g)?.length, 1);
    const start = html.indexOf('id="' + section + 'Section" class="content-section active"');
    assert.ok(start > 0 && html.indexOf('<h1') > start);
    assert.equal(html.match(/data-workspace-guide/g)?.length, 1);
    assert.match(html, /<link rel="canonical"/);
  });
}

test('Negotiation preserves browser requests and correct canonical URLs', async () => {
  const config = JSON.parse(read('vercel.json'));
  const full = await homeTextResponse('GET', new URL('/llms-full.txt', origin)).text();
  for (const path of tools) {
    const url = new URL(path, origin);
    for (const accept of ['*/*', 'text/html', 'text/markdown;q=0', 'text/markdown, text/html']) {
      assert.equal(homeTextResponse('GET', url, accept), undefined);
    }
    assert.equal(homeTextResponse('POST', url, 'text/markdown'), undefined);
    assert.equal(homeTextResponse('HEAD', url, 'text/markdown').body, null);
    const response = homeTextResponse('GET', url, 'text/markdown');
    assert.equal(response.headers.get('vary'), 'Accept');
    assert.ok(response.headers.get('link').includes(url.href));
    assert.ok(full.includes(await response.text()));
    assert.ok(config.headers.some(rule => rule.source === path && rule.headers.some(h => h.key === 'Vary' && h.value === 'Accept')));
  }
  for (const path of ['/llms.txt', '/index.md', '/llms-full.txt', '/.well-known/agent.json']) {
    const response = homeTextResponse('GET', new URL(path, origin));
    assert.match(response.headers.get('cache-control'), /public, max-age=300/);
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, follow');
    if (path.endsWith('.json')) for (const tool of (await response.json()).webMCP.tools) assert.ok(read('js/home/home.js').includes(tool));
  }
});

test('Application and breadcrumb data on six utility pages', () => {
  for (const path of ['scanner/index','gif-maker','pgn-replayer','puzzles','fritz','endgame-tablebase']) {
    const html = read(path + '.html');
    assert.equal(html.match(/<h1\b/g)?.length, 1, path);
    const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .flatMap(match => JSON.parse(match[1])['@graph'] || []);
    const app = data.find(item => item['@type'] === 'SoftwareApplication');
    assert.equal(data.find(item => item['@type'] === 'BreadcrumbList').itemListElement.at(-1).item, app.url);
    assert.ok(html.includes('rel="canonical" href="' + app.url + '"'), path);
  }
});

test('Dated sitemap retains Lichess production gate', async () => {
  for (const enabled of ['true','false']) {
    const xml = await lichessPresentationResponse('GET', new URL('/sitemap.xml', origin),
      {CAISSA_LICHESS_CONNECT_ENABLED:enabled, VERCEL_ENV:'production'}).text();
    assert.equal(xml.includes('/lichess</loc>'), enabled === 'true');
    assert.doesNotMatch(xml, /\/vault<\/loc>/);
    assert.equal(xml.match(/<loc>/g).length, xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g).length);
  }
});

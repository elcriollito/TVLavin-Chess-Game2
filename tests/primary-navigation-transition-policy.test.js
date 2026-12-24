import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import legacyShell from '../api/legacy-shell.js';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('CaissaPrimaryNavigationTransitionPolicy@1.0.0 is generation-based and timer-free', () => {
  const source = read('js/caissa-primary-navigation-transition-policy.js');
  assert.match(source, /CaissaPrimaryNavigationTransitionPolicy@1\.0\.0/);
  assert.match(source, /generation \+= 1/);
  assert.match(source, /data-caissa-navigation-pending/);
  assert.match(source, /data-caissa-surface/);
  assert.match(source, /Loading \$\{destination\}/);
  assert.match(source, /role', 'status'/);
  assert.match(source, /aria-live', 'polite'/);
  assert.match(source, /function fail/);
  assert.match(source, /Return to Play/);
  assert.doesNotMatch(source, /setTimeout|setInterval|location\.reload/);
});

test('canonical navigation inventory contains no root section-query destinations', () => {
  const source = read('js/caissa-primary-navigation.js');
  for (const route of ['/insights', '/analyze', '/arena', '/cheater-insight', '/game-library/champions', '/history', '/dos-chess']) {
    assert.match(source, new RegExp(`route: '${route.replace('/', '\\/')}'`));
  }
  assert.doesNotMatch(source, /route: '\/\?section=(?:insights|analyze|arena|cheater-insight|library|history|dosChess)'/);
});

test('server and Vercel route every canonical surface to its intended shell', () => {
  const server = read('server.js');
  const config = JSON.parse(read('vercel.json'));
  for (const route of ['/insights', '/fics', '/analyze', '/spectator-tv', '/arena', '/cheater-insight', '/history', '/dos-chess']) {
    assert.match(server, new RegExp(route.replace('/', '\\/')));
    const destinations = config.rewrites.filter(rule => rule.source === route).map(rule => rule.destination);
    assert.deepEqual(destinations, [`/api/legacy-shell?route=${route.slice(1)}`], route);
    const headers = {};
    const response = { setHeader(name, value) { headers[name] = value; }, end(html) { this.html = html; } };
    legacyShell({ method: 'GET', query: { route: route.slice(1) } }, response);
    assert.equal(response.statusCode, 200, route);
    assert.equal(headers['Content-Type'], 'text/html; charset=utf-8', route);
    assert.ok(response.html.includes(`<link rel="canonical" href="https://www.caissa-chess.org${route}">`), route);
    const scripts = html => html.match(/<script\b[^>]*\bsrc="[^"]+"[^>]*>/g);
    assert.deepEqual(scripts(response.html), scripts(read('index.html')), route);
    if (route === '/insights') assert.match(response.html, /id="insightsSection" class="content-section active"/);
  }
  assert.match(server, /pathname === '\/game-library'.*game-library\.html/s);
  assert.ok(config.rewrites.some(rule =>
    rule.source === '/game-library' && rule.destination === '/game-library.html'));
});

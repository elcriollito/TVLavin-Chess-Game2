import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const inventory = JSON.parse(read('config/caissa-public-route-inventory.json'));

test('CaissaPublicRouteInventory@1.4.0 is complete, unique, and ordered', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const sitemap = read('public/sitemap.xml');
  const routeIsOwned = canonicalPath => vercel.rewrites.some(rule => {
    const pattern = rule.source
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/:[^/]+/g, '[^/]+');
    return new RegExp(`^${pattern}$`).test(canonicalPath);
  });
  assert.equal(inventory.contractId, 'CaissaPublicRouteInventory@1.4.0');
  assert.equal(inventory.publicCanonicalRoutes.find(item => item.id === 'home')?.canonicalPath, '/');
  assert.equal(inventory.redirectsAndAliases.some(item => item.redirectFrom === '/'), false);
  assert.deepEqual(inventory.primaryNavigation.slice(0, 7).map(item => item.label), ['Play', 'CAISSA Online', 'CAISSA Classic', 'FICS', 'Lichess Connect', 'Playchess', 'Fritz']);
  assert.equal(inventory.primaryNavigation[1].canonicalPath, '/online');
  assert.equal(inventory.primaryNavigation[4].featureFlag, 'CAISSA_LICHESS_CONNECT_ENABLED');
  assert.equal(inventory.primaryNavigation[7].label, 'Puzzles');
  assert.equal(inventory.primaryNavigation[8].label, 'Chess Gym');
  assert.equal(inventory.primaryNavigation[8].canonicalPath, '/chess-gym');
  assert.equal(inventory.primaryNavigation[9].label, 'Opening Trainer');
  assert.equal(inventory.primaryNavigation[9].canonicalPath, '/opening-trainer');
  assert.equal(inventory.primaryNavigation[14].label, 'Endgame Tablebase');
  assert.equal(inventory.primaryNavigation[17].label, 'CAISSA PGN Reader');
  assert.equal(inventory.primaryNavigation[19].label, 'Lichess TV');
  assert.equal(inventory.primaryNavigation[20].label, 'Live Blitz');
  assert.equal(inventory.primaryNavigation[21].label, 'Live Tournaments');
  assert.equal(inventory.primaryNavigation[22].label, 'Engine Arena');
  assert.equal(inventory.primaryNavigation[23].label, 'Scanner');
  assert.equal(inventory.primaryNavigation[23].canonicalPath, '/scanner');
  assert.equal(inventory.primaryNavigation[23].group, 'tools');
  assert.equal(inventory.primaryNavigation.find(item => item.id === 'gif-studio')?.canonicalPath, '/gif-maker');
  assert.equal(inventory.primaryNavigation.find(item => item.id === 'gif-studio')?.group, 'tools');
  assert.equal(inventory.primaryNavigation[34].group, 'more');
  assert.equal(inventory.primaryNavigation[38].group, 'social-footer');
  assert.equal(inventory.primaryNavigation.some(item => item.id === 'library'), false);
  assert.equal(inventory.primaryNavigation.find(item => item.id === 'world-champions')?.canonicalPath, '/game-library/champions');
  assert.equal(inventory.publicCanonicalRoutes.find(item => item.id === 'game-library-legacy')?.canonicalPath, '/game-library');
  assert.equal(inventory.publicCanonicalRoutes.some(item => item.canonicalPath === '/database'), false);
  assert.equal(inventory.redirectsAndAliases.some(item => item.redirectFrom === '/database' && item.redirectTo === '/eco'), true);
  assert.equal(inventory.primaryNavigation.some(item => item.id === 'interactive-diagrams'), false);
  assert.deepEqual(inventory.primaryNavigation.map(item => item.navigationPosition), Array.from({ length: inventory.primaryNavigation.length }, (_, index) => index + 1));
  assert.equal(new Set(inventory.primaryNavigation.map(item => item.id)).size, inventory.primaryNavigation.length);
  assert.equal(new Set(inventory.primaryNavigation.map(item => item.navigationPosition)).size, inventory.primaryNavigation.length);
  const canonicalPages = [...inventory.primaryNavigation, ...inventory.publicCanonicalRoutes]
    .filter(item => item.type === 'internal-page');
  assert.equal(new Set(canonicalPages.map(item => item.canonicalPath)).size, canonicalPages.length,
    'incompatible page records duplicate a canonical URL');
  for (const item of canonicalPages) {
    assert.ok(routeIsOwned(item.canonicalPath) || sitemap.includes(`<loc>https://www.caissa-chess.org${item.canonicalPath}</loc>`),
      `${item.canonicalPath} has no routing owner`);
  }
  for (const item of [...inventory.primaryNavigation, ...inventory.publicCanonicalRoutes, ...inventory.redirectsAndAliases, ...inventory.protectedRoutes]) {
    for (const field of ['id', 'label', 'owner', 'type', 'status']) assert.ok(item[field], `${item.id || 'record'} lacks ${field}`);
  }
  assert.equal(inventory.externalDestinations.length, 4);
  for (const item of inventory.externalDestinations) {
    assert.equal(item.explicitClickRequired, true);
    if (item.target === '_blank') assert.equal(item.rel, 'noopener noreferrer');
  }
});

test('redirects and protected families remain owned and fail closed', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const middleware = read('middleware.js');
  for (const redirect of inventory.redirectsAndAliases) {
    const owner = vercel.redirects.find(rule => rule.source === redirect.redirectFrom);
    assert.ok(owner, redirect.redirectFrom);
    assert.equal(owner.destination, redirect.redirectTo);
    assert.equal(redirect.expectedStatus, owner.permanent ? 308 : 307);
  }
  for (const redirect of inventory.redirectsAndAliases.filter(item => item.redirectFrom.startsWith('/play/beta'))) {
    assert.match(middleware, new RegExp(`\\['${redirect.redirectFrom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}', '${redirect.redirectTo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\]`));
  }
  for (const token of ['/play-v2.html', '/play-v2-public-beta.html', '/play-v2-invite.html', '/play-v2-promotion-qa.html', '/play-v2-ipad-analyze-diagnostic.html']) {
    assert.match(middleware, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(middleware, /PLAY_BETA_ENDPOINT_UNAVAILABLE/);
  const protectedRewrites = new Map(vercel.rewrites.map(rule => [rule.source, rule.destination]));
  for (const source of ['/play/beta/:path*', '/play-v2.html', '/play-v2-public-beta.html', '/play-v2-invite.html', '/play-v2-promotion-qa.html', '/play-v2-ipad-analyze-diagnostic.html']) {
    assert.equal(protectedRewrites.get(source), '/play-v2-unavailable.html', `${source} is no longer fail-closed`);
  }
});

test('JSON and Markdown regenerate byte-for-byte without drift', () => {
  const beforeJson = read('config/caissa-public-route-inventory.json');
  const beforeMarkdown = read('docs/architecture/CAISSA_PUBLIC_ROUTE_AND_NAVIGATION_INVENTORY.md');
  const result = spawnSync(process.execPath, ['scripts/build-caissa-public-route-inventory.mjs', '--check'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read('config/caissa-public-route-inventory.json'), beforeJson);
  assert.equal(read('docs/architecture/CAISSA_PUBLIC_ROUTE_AND_NAVIGATION_INVENTORY.md'), beforeMarkdown);
  assert.match(beforeMarkdown, new RegExp(`Primary navigation entries: ${inventory.counts.primaryNavigationEntries}`));
  assert.match(beforeMarkdown, /Any task that adds, removes, renames, redirects, protects, or reorders/);
});

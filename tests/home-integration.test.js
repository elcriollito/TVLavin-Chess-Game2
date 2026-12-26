import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { load } from 'cheerio';
import middleware from '../middleware.js';

const root = path.resolve(import.meta.dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

function loadNavigation() {
  const window = {};
  const document = { querySelectorAll: () => [] };
  vm.runInNewContext(read('js/caissa-primary-navigation.js'), { window, document });
  return window.CaissaPrimaryNavigation;
}

function loadHomeContract() {
  const context = {};
  context.globalThis = context;
  vm.runInNewContext(read('js/home/home.js'), context);
  return context.CaissaHomeContract;
}

test('root is a non-redirecting Home rewrite in Vercel and the local server', () => {
  const vercel = JSON.parse(read('vercel.json'));
  assert.equal(vercel.redirects.some(rule => rule.source === '/'), false);
  assert.deepEqual(vercel.rewrites.find(rule => rule.source === '/'), {
    source: '/',
    destination: '/home.html'
  });
  const rootHeaders = vercel.headers.find(rule => rule.source === '/')?.headers || [];
  assert.match(rootHeaders.find(header => header.key === 'Cache-Control')?.value || '', /no-store/);

  const server = read('server.js');
  assert.match(server, /filePath = '\.\/home\.html'/);
  assert.doesNotMatch(server, /pathname === '\/'[\s\S]{0,150}Location: '\/play'/);
});
test('middleware rewrites root requests to Home while retaining legacy root aliases', async () => {
  const root = middleware(new Request('https://www.caissa-chess.org/'));
  assert.equal(root.status, 200);
  assert.equal(new URL(root.headers.get('x-middleware-rewrite')).pathname, '/home.html');

  const campaign = middleware(new Request('https://www.caissa-chess.org/?utm_source=release'));
  const campaignTarget = new URL(campaign.headers.get('x-middleware-rewrite'));
  assert.equal(campaignTarget.pathname, '/home.html');
  assert.equal(campaignTarget.searchParams.get('utm_source'), 'release');

  const classic = middleware(new Request('https://www.caissa-chess.org/?section=yahooClassic'));
  assert.equal(classic.status, 308);
  assert.equal(new URL(classic.headers.get('location')).pathname, '/yahoo-classic');

  const help = middleware(new Request('https://www.caissa-chess.org/?action=help'));
  assert.equal(help.status, 308);
  assert.equal(new URL(help.headers.get('location')).pathname, '/help');
});

test('Home owns canonical metadata and preserves the approved product boundaries', () => {
  const $ = load(read('home.html'));
  assert.equal($('link[rel="canonical"]').attr('href'), 'https://www.caissa-chess.org/');
  assert.equal($('meta[name="robots"]').attr('content'), 'index, follow');
  assert.equal($('#all-tools-groups').length, 1);
  assert.equal($('#chat-title').text(), 'CAISSA Chat');
  assert.equal($('.chat-panel').text().includes('Coming next'), true);
  assert.equal($('script[src*="mentor"]').length, 0);
  assert.equal($('a[href*="/mentor"]').length, 0);
  assert.equal($('a[href="/yahoo-classic"].desktop-only').length, 1);
  assert.equal($('.sidebar a[href="/online"]').text().trim(), 'CAISSA Online');
  assert.equal($('.mobile-nav a[href="/online"]').text().trim(), 'Online');
  assert.equal($('.online-callout').text().includes('CAISSA Online'), true);
  assert.equal($('.online-callout').text().includes('Play against other people'), true);
  assert.equal($('.online-callout a[href="/online"]').text().trim(), 'Play online');
  assert.equal($('.season-label').length, 0);
  assert.equal($.root().text().includes('Home · 2026 season'), false);
  assert.equal($('.sidebar a[href="/scanner"]').text().trim(), 'Scanner');
  assert.equal($('.mobile-nav a[href="/scanner"]').text().trim(), 'Scanner');
  assert.equal($('.scanner-home-card[href="/scanner"]').length, 1);
  assert.equal($('.scanner-home-card .scanner-home-heading strong').text().trim(), 'CAISSA Scanner');
  assert.equal($('.scanner-home-card .scanner-home-badge').text().trim(), 'Public Beta');
  assert.equal($('.scanner-home-card .scanner-home-description').text().trim(), 'Scan a chess position from your phone.');
  assert.equal($('.scanner-home-card .scanner-home-action').text().trim(), 'Open Scanner');
  assert.equal($('script[src*="scanner"],link[href*="scanner"]').length, 0, 'Home must not preload Scanner assets');
  assert.equal($('[data-tool]').toArray().every(node => ($(node).attr('href') || '').startsWith('/')), true);
  assert.equal($('a[href^="https://www.caissa-chess.org"]').length, 0);
  assert.equal($('html').attr('data-caissa-clerk-ui'), '');
});

test('All tools is sourced from the existing primary navigation contract', () => {
  const navigation = loadNavigation();
  const internal = navigation.inventory.primary.filter(item => item.route.startsWith('/'));
  const vercel = JSON.parse(read('vercel.json'));
  const owned = new Set(vercel.rewrites.map(rule => rule.source));
  const shellRoutes = new Set(['/fics', '/analyze', '/spectator-tv', '/arena', '/cheater-insight', '/history', '/dos-chess', '/academy']);

  assert.equal(internal.length, 34);
  assert.equal(new Set(internal.map(item => item.route)).size, internal.length);
  assert.ok(internal.some(item => item.route === "/tools/polyglot-reader"));
  assert.equal(navigation.inventory.primary.filter(item => item.route === '/online').length, 1);
  assert.equal(navigation.inventory.primary.filter(item => item.route === '/scanner').length, 1);
  const scanner = navigation.inventory.primary.find(item => item.id === 'scanner');
  assert.equal(scanner.allToolsLabel, 'CAISSA Scanner');
  assert.equal(scanner.statusLabel, 'Public Beta');
  assert.equal(scanner.description, 'Scan chess positions from screenshots, websites, broadcasts, and photos of 2D boards.');
  for (const item of internal) {
    assert.ok(owned.has(item.route) || shellRoutes.has(item.route) || item.route === '/play', `${item.label} has no route owner`);
  }
  assert.match(read('js/home/home.js'), /CaissaPrimaryNavigation/);
  assert.match(read('js/home/home.js'), /inventory\?\.groups/);
});

test('Home auth and progress presentation distinguishes loading, guest, connected, empty and error', () => {
  const contract = loadHomeContract();
  assert.equal(contract.classifyAuth(null), 'loading');
  assert.equal(contract.classifyAuth({ isLoaded: true, status: 'signed-out' }), 'guest');
  assert.equal(contract.classifyAuth({ isLoaded: true, status: 'unavailable' }), 'error');
  assert.equal(contract.classifyAuth({ isLoaded: true, status: 'authenticated', isSignedIn: true, userId: 'user_1' }), 'signed-in');

  assert.deepEqual(
    { ...contract.normalizePuzzleProgress({ progress: { rating: 1800, solved: 0, failed: 0 } }) },
    { state: 'empty', solved: 0, failed: 0, attempts: 0 }
  );
  assert.deepEqual(
    { ...contract.normalizePuzzleProgress({ progress: { rating: 1824.4, solved: 3, failed: 1 } }) },
    { state: 'ready', rating: 1824, solved: 3, failed: 1, attempts: 4 }
  );
  assert.equal(contract.normalizePuzzleProgress({ progress: { rating: 1800, solved: -1, failed: 0 } }).state, 'error');

  const source = read('js/home/home.js');
  assert.match(source, /import\('\/js\/puzzles\/account-progress-api\.js'\)/);
  assert.match(source, /event\.persisted/);
  assert.match(source, /auth\.userId !== userId/);
  assert.match(source, /caissa\.home\.recent-tools\.v1/);
  assert.match(source, /Account & identity/);
  assert.match(source, /import\('\/js\/identity\/public-identity-dialog\.js'\)/);
  assert.match(source, /openPublicIdentityAccount\(\{ auth, opener \}\)/);
  assert.match(source, /publicIdentityModulePromise = null/);
  assert.match(source, /openUserProfile/);
  assert.match(source, /authHref\('signin'\)/);
  assert.match(source, /REGISTRATION_OPEN === true/);
  assert.match(source, /authHref\('signup'\)/);
  assert.doesNotMatch(source, /recent games|continue position|streak|accuracy/i);
});

test('Home Settings reuses the supported CAISSA locale preference without fictitious controls', () => {
  const $ = load(read('home.html'));
  assert.equal($('#home-settings').attr('aria-labelledby'), 'home-settings-title');
  assert.deepEqual($('#home-language option').toArray().map(option => $(option).attr('value')), ['en', 'es', 'pt']);
  assert.equal($('#home-language').attr('data-caissa-locale-select'), '');
  const settings = $('#home-settings').text();
  assert.doesNotMatch(settings, /notifications|connections|privacy controls|board theme|piece set/i);
});

test('tool-shell brand provides a Home return path without replacing tool menus', () => {
  const navigationSource = read('js/caissa-primary-navigation.js');
  const standaloneSource = read('js/caissa-standalone-sidebar.js');
  assert.match(navigationSource, /brand\.setAttribute\('href', '\/'\)/);
  assert.match(navigationSource, /shell\.returnHome/);
  assert.match(standaloneSource, /<a href="\/" class="nav-logo"/);
  assert.equal(loadNavigation().inventory.primary[0].route, '/play');
});


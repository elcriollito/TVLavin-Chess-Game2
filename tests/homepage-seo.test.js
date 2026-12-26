import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { load } from 'cheerio';

const root = path.resolve(import.meta.dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const expectedTitle = 'Play Chess Online, Solve Puzzles & Analyze Games | CAISSA Chess';
const canonical = 'https://www.caissa-chess.org/';
const sections = [
  'play', 'fics', 'history', 'dosChess', 'insights', 'help', 'spectator',
  'library', 'settings', 'cheater-insight', 'academy', 'arena', 'analyze',
  'mentor', 'yahooClassic'
];

test('homepage search and social metadata are aligned on the Home document', () => {
  const $ = load(read('home.html'));

  assert.equal($('title').length, 1);
  assert.equal($('h1').text(), 'Play chess online, solve puzzles and analyze games');
  assert.equal($('#mobile-home-intro').text(), $('h1').text());
  const description = $('meta[name="description"]').attr('content');
  assert.match(description, /Stockfish/);
  assert.equal($('meta[property="og:description"]').attr('content'), description);
  assert.equal($('meta[name="twitter:description"]').attr('content'), description);
  assert.equal($('title').text(), expectedTitle);
  assert.ok(expectedTitle.length >= 40 && expectedTitle.length < 70);
  assert.equal($('meta[property="og:title"]').attr('content'), expectedTitle);
  assert.equal($('meta[name="twitter:title"]').attr('content'), expectedTitle);
  assert.equal($('link[rel="canonical"]').attr('href'), canonical);
  assert.equal($('meta[property="og:url"]').attr('content'), canonical);
  assert.equal($('meta[name="twitter:url"]').attr('content'), canonical);
  assert.equal($('meta[name="robots"]').attr('content'), 'index, follow');
});
test('homepage structured data parses and retains the canonical site identity', () => {
  const $ = load(read('home.html'));
  const schemas = $('script[type="application/ld+json"]').toArray()
    .map(node => JSON.parse($(node).text()));

  assert.deepEqual(schemas.map(schema => schema['@type']), ['WebSite', 'Organization', 'FAQPage']);
  assert.equal(schemas[0]['@id'], `${canonical}#website`);
  assert.equal(schemas[0].name, 'CAISSA Chess');
  assert.equal(schemas[0].url, canonical);
  assert.equal(schemas[0].publisher['@id'], `${canonical}#organization`);
  assert.equal(schemas[1]['@id'], `${canonical}#organization`);
});

test('application-state parameter URLs stay out of the sitemap', () => {
  const sitemap = read('public/sitemap.xml');

  for (const section of sections) {
    assert.ok(!sitemap.includes(`?section=${section}`), `sitemap exposes ${section}`);
  }
  assert.ok(!sitemap.includes('<loc>https://www.caissa-chess.org/?'), 'sitemap exposes a homepage query URL');
});

test('the tool shell no longer claims the Home canonical URL', () => {
  const shell = load(read('index.html'));
  assert.equal(shell('link[rel="canonical"]').length, 0);
  assert.equal(shell('meta[property="og:url"]').length, 0);
  assert.equal(shell('meta[name="twitter:url"]').length, 0);
  assert.match(read('js/legacy-canonical-section-route-policy.js'), /applyDocumentMetadata/);
});

test('revised homepage title is unique across repository HTML', () => {
  const htmlFiles = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.vercel') continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.name.endsWith('.html')) htmlFiles.push(absolute);
    }
  };
  walk(root);

  const matches = htmlFiles.filter(file => load(fs.readFileSync(file, 'utf8'))('title').text() === expectedTitle);
  assert.deepEqual(matches.map(file => path.relative(root, file)), ['home.html']);
});

test('one main contains both layouts and the visible FAQ matches its schema', () => {
  const $ = load(read('home.html'));
  assert.equal($('main, [role="main"]').length, 1);
  assert.equal($('h1').length, 1);
  assert.equal($('main #mobile-main, main .dashboard').length, 2);
  const [, org, faq] = $('head script[type="application/ld+json"]').toArray()
    .map(node => JSON.parse($(node).text()));
  const questions = $('main #faq .faq-answers article').toArray();
  assert.ok(questions.length >= 6);
  assert.deepEqual(faq.mainEntity, questions.map(node => ({
    '@type': 'Question',
    name: $(node).find('h3').text(),
    acceptedAnswer: { '@type': 'Answer', text: $(node).find('p').text() }
  })));
  assert.equal($('#faq > p').text(), org.description);
  const about = load(read('about.html'));
  for (const href of [...org.sameAs, 'mailto:' + org.email]) {
    assert.equal($('#faq [aria-label="About and contact"] a[href="' + href + '"]').length, 1);
    assert.ok(about('a[href^="' + href + '"]').length);
  }
});

test('optional WebMCP search only returns public canonical resources', async () => {
  const context = {};
  vm.runInNewContext(read('js/home/home.js'), context);
  const run = modelContext => context.CaissaHomeContract.registerPublicSearch({ modelContext });
  assert.equal(await run(undefined), 'unavailable');
  assert.equal(await run({ registerTool: async () => { throw new Error('disabled'); } }), 'rejected');
  let tool;
  assert.equal(await context.CaissaHomeContract.registerPublicSearch({
    defaultView: { navigator: { modelContext: { registerTool(definition) { tool = definition; } } } }
  }), 'registered');
  assert.equal(tool.name, 'search_caissa');
  assert.equal(await run({ registerTool: async definition => { tool = definition; } }), 'registered');
  assert.equal(tool.name, 'search_caissa');
  assert.equal(tool.annotations.readOnlyHint, true);
  const search = async query => JSON.parse(await tool.execute({ query }));
  assert.deepEqual((await search('POLYGLOT reader')).map(item => item.url), [canonical + 'tools/polyglot-reader']);
  for (const query of ['  ', 'x'.repeat(101), 'account', 'javascript:', 42]) {
    assert.deepEqual(await search(query), []);
  }
  const sitemap = read('public/sitemap.xml');
  for (const [, route] of read('js/home/home.js').matchAll(/\['(\/[^']+)',/g)) {
    assert.ok(sitemap.includes('<loc>' + canonical + route.slice(1) + '</loc>'), route);
  }
});

test('production Home with Lichess enabled serves the current guide and assets', async () => {
  const { lichessPresentationResponse } = await import('../api/_lib/lichess-presentation.js');
  const response = lichessPresentationResponse('GET', new URL(canonical), {
    VERCEL_ENV: 'production', CAISSA_LICHESS_CONNECT_ENABLED: 'true'
  });
  const source = load(read('home.html'));
  const served = load(await response.text());
  assert.equal(served('main').length, 1);
  assert.equal(served('[data-tool-id="lichess"]').length, 1);
  for (const selector of ['#faq', 'script[type="application/ld+json"]', 'script[src^="/js/home/"]', 'link[href^="/css/home/"]']) {
    const markup = $ => $(selector).toArray().map(node => $.html(node));
    assert.deepEqual(markup(served), markup(source), selector);
  }
});

test('FAQ search works locally for visitors and returns the same public answers to agents', async () => {
  const $ = load(read('home.html'));
  assert.equal($('#faq form[toolname="search_caissa_faq"][toolautosubmit]').length, 1);
  assert.equal($('#faq article[hidden], #faq details').length, 0);
  assert.equal($('.guide-examples a').length, 2);
  for (const link of $('.guide-examples a').toArray()) {
    assert.ok(read('public/sitemap.xml').includes(canonical + $(link).attr('href').slice(1) + '</loc>'));
  }
  const events = {};
  const input = { value: 'What is the Ruy López?', addEventListener(name, fn) { events[name] = fn; } };
  const output = {};
  const form = {
    hidden: true, elements: { namedItem: () => input }, querySelector: () => output,
    addEventListener(name, fn) { events[name] = fn; }
  };
  const cards = $('#faq article').toArray().map(node => ({
    querySelector: selector => ({ textContent: $(node).find(selector).text() })
  }));
  const context = {};
  vm.runInNewContext(read('js/home/home.js'), context);
  context.CaissaHomeContract.setupFaqSearch({ getElementById: () => form, querySelectorAll: () => cards });
  assert.equal(form.hidden, false);
  let result;
  let prevented = false;
  events.submit({ preventDefault() { prevented = true; }, agentInvoked: true,
    respondWith(promise) { assert.ok(prevented); result = promise; } });
  const matches = await result;
  assert.equal(matches.length, 1);
  assert.match(matches[0].answer, /3.Bb5/);
  assert.equal(cards.filter(card => !card.hidden).length, 1);
  input.value = '<script>';
  events.submit({ preventDefault() {} });
  assert.match(output.textContent, /No matches/);
  events.reset();
  assert.ok(cards.every(card => !card.hidden));
});

test('the featured puzzle has exactly one mate in one, matching the solution', () => {
  const $ = load(read('home.html'));
  const context = {};
  vm.runInNewContext(read('assets/vendor/chess.js/chess-0.10.3.min.js'), context);
  const game = new context.Chess($('.hero-board').attr('data-fen') + ' w - - 0 1');
  const mates = Array.from(game.moves()).filter(move => move.endsWith('#'));
  assert.deepEqual(mates, ['Re8#']);
  assert.equal($('.hero-position figcaption strong').text(), '1.' + mates[0]);
  assert.equal($('.hero-position details[open]').length, 0);
});

test('opening lookup uses only the public ECO catalog on demand and handles missing entries', async () => {
  const catalog = JSON.parse(read('public/data/eco/eco_codes.json'));
  const requests = [];
  const context = { AbortSignal, fetch: async (url, options) => {
    requests.push({ url, credentials: options.credentials, redirect: options.redirect });
    return { ok: true, json: async () => catalog };
  } };
  vm.runInNewContext(read('js/home/home.js'), context);
  const register = context.CaissaHomeContract.registerOpeningLookup;
  assert.equal(await register({}), 'unavailable');
  let tool;
  assert.equal(await register({ modelContext: { registerTool(t) { tool = t; } } }), 'registered');
  assert.equal(tool.name, 'lookup_caissa_eco');
  assert.equal(tool.annotations.readOnlyHint, true);
  const lookup = async code => JSON.parse(await tool.execute({ code }));
  for (const code of ['https://example.com', 'Z99', 'A000', 42, '../']) {
    assert.equal((await lookup(code)).status, 'invalid_code');
  }
  assert.equal(requests.length, 0);
  const $ = load(read('home.html'));
  for (const link of $('#faq a[href^="/eco/"]').toArray()) {
    const href = $(link).attr('href');
    const answer = await lookup(href.slice(-3).toLowerCase());
    assert.equal(answer.url, canonical + href.slice(1));
    assert.ok($(link).text().includes(answer.name));
  }
  assert.deepEqual(await lookup('c60'), { code: 'C60', name: 'Ruy Lopez',
    moves: '1. e4 e5 2. Nf3 Nc6 3. Bb5', url: canonical + 'eco/C60' });
  const missing = Array.from({ length: 500 }, (_, i) =>
    'ABCDE'[Math.floor(i / 100)] + String(i % 100).padStart(2, '0'))
    .find(code => !catalog.some(row => row.code === code));
  if (missing) assert.equal((await lookup(missing)).status, 'not_in_catalog');
  for (const request of requests) assert.deepEqual(request, {
    url: '/public/data/eco/eco_codes.json', credentials: 'omit', redirect: 'error'
  });
  context.fetch = async () => ({ ok: false });
  assert.equal((await lookup('C60')).status, 'unavailable');
});

test('Home exposes named navigation and one main in both presentations', async () => {
  const { enabledHomeDocument } = await import('../api/_lib/lichess-presentation-documents.js');
  for (const html of [read('home.html'), enabledHomeDocument]) {
    const $ = load(html);
    assert.equal($('main').length, 1);
    assert.equal($('main h1').length, 1);
    assert.equal($('nav[aria-label]').length, 2);
    assert.equal($('footer').length, 1);
    assert.equal($('main nav.mobile-card-list[aria-label] [data-mobile-destination]').length, 9);
    assert.equal($('[role="group"][aria-labelledby="all-tools-title"] > #all-tools-groups').length, 1);
    assert.equal($('#discover-title').length, 1);
    assert.equal($('#faq-search input[toolparamdescription]').length, 1);
  }
});

test('WebMCP resolves short questions to specific public destinations without broad empty searches', async () => {
  const context = {};
  vm.runInNewContext(read('js/home/home.js'), context);
  const tools = new Map();
  const doc = { modelContext: { async registerTool(tool) { tools.set(tool.name, tool); } },
    defaultView: { navigator: { modelContext: { registerTool() { throw Error('duplicate'); } } } } };
  const api = context.CaissaHomeContract;
  assert.deepEqual(await Promise.all([api.registerPublicSearch(doc), api.registerOpeningLookup(doc)]),
    ['registered', 'registered']);
  assert.equal(tools.size, 2);
  const search = async query => JSON.parse(await tools.get('search_caissa').execute({ query })).map(x => x.url);
  assert.deepEqual(await search('How do I analyze a PGN?'), [canonical + 'analyze']);
  assert.deepEqual(await search('Where can I play chess with a bot?'), [canonical + 'play/bots']);
  assert.deepEqual(await search('chess coach'), [canonical + 'play/coach']);
  for (const q of ['?', 'how do I', 'my account', '!!!', '私人']) assert.deepEqual(await search(q), []);
});

test('public text routes mirror the FAQ and only link to public resources', async () => {
  const { default: middleware, config } = await import('../middleware.js');
  const $ = load(read('home.html'));
  assert.equal($('head link[rel="alternate"][type="text/markdown"]').attr('href'), canonical + 'index.md');
  for (const [path, type] of [['llms.txt', 'text/plain'], ['index.md', 'text/markdown']]) {
    assert.ok(config.matcher.includes('/' + path));
    const response = middleware(new Request(canonical + path));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type + '; charset=utf-8');
    const body = await response.text();
    assert.ok(body.startsWith('# CAISSA Chess\n'));
    assert.doesNotMatch(body, /<script|\/lichess|\/api\/|\/account|\/beta/);
    const links = [...body.matchAll(/\]\(([^)]+)\)/g)];
    assert.ok(links.length >= 11);
    for (const [, url] of links) {
      if (![canonical + 'index.md', canonical + 'llms-full.txt'].includes(url)) assert.ok(read('public/sitemap.xml').includes('<loc>' + url + '</loc>'), url);
    }
    if (path === 'index.md') {
      $('#faq article').each((_, card) => {
        assert.ok(body.includes('### ' + $(card).find('h3').text() + '\n\n' + $(card).find('p').text()));
      });
    }
    const head = middleware(new Request(canonical + path, { method: 'HEAD' }));
    assert.equal(head.body, null);
    assert.equal(head.headers.get('content-type'), response.headers.get('content-type'));
  }
});

test('Home only returns Markdown when specifically preferred and retains redirects', async () => {
  const { default: middleware } = await import('../middleware.js');
  const get = (accept, path = '', method = 'GET') => middleware(new Request(canonical + path, { method, headers: { accept } }));
  const expected = await get('*/*', 'index.md').text();
  for (const accept of ['text/markdown', 'text/markdown, */*;q=0.1', 'text/html;q=0.2, TEXT/MARKDOWN;q=0.8']) {
    const response = get(accept);
    assert.equal(response.headers.get('vary'), 'Accept');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=3600');
    assert.equal(await response.text(), expected);
    assert.equal(get(accept, '', 'HEAD').body, null);
  }
  for (const accept of ['*/*', 'text/*', 'text/html', 'text/markdown;q=0', 'text/markdown;q=bad',
    'text/html, text/markdown', 'text/markdown;q=0.1, text/html', 'text/html,application/xhtml+xml,*/*;q=0.8']) {
    assert.doesNotMatch(get(accept).headers.get('content-type') || '', /markdown/);
  }
  for (const query of ['?section=yahooClassic', '?action=help']) assert.equal(get('text/markdown', query).status, 308);
  const root = JSON.parse(read('vercel.json')).headers.find(rule => rule.source === '/');
  assert.ok(root.headers.some(header => header.key === 'Vary' && header.value === 'Accept'));
});

test('each practice, study and spectator card has its own heading, explanation and destination', async () => {
  const { enabledHomeDocument } = await import('../api/_lib/lichess-presentation-documents.js');
  for (const [html, count] of [[read('home.html'), 9], [enabledHomeDocument, 10]]) {
    const $ = load(html);
    const cards = $('ul.tool-grid > li > a, ul.explore-grid > li > a, ul.watch-grid > li > a');
    assert.equal(cards.length, count);
    cards.each((_, card) => {
      assert.ok($(card).attr('href').startsWith('/'));
      assert.equal($(card).find('h3').length, 1);
      assert.ok($(card).find('p').text().trim().length > 24);
    });
  }
});

test('live game answers, dashboard links and public search agree on the two broadcasts', async () => {
  const $ = load(read('home.html'));
  const context = {};
  vm.runInNewContext(read('js/home/home.js'), context);
  let tool;
  await context.CaissaHomeContract.registerPublicSearch({ modelContext: { registerTool(t) { tool = t; } } });
  const search = async query => JSON.parse(await tool.execute({ query })).map(item => new URL(item.url).pathname);
  const routes = [$('.watch-card[data-tool="tv"]').attr('href'), $('[data-mobile-destination="watch-games"]').attr('href')];
  assert.deepEqual(routes, ['/spectator-tv', '/watch/lichess-tv']);
  const answer = $('#faq article').filter((_, node) => $(node).find('h3').text().includes('watch live chess'));
  assert.equal(answer.length, 1);
  assert.deepEqual(answer.find('a').toArray().map(a => $(a).attr('href')), routes);
  assert.deepEqual(await search('Where can I watch live chess games?'), routes);
  assert.deepEqual(await search('FICS TV'), [routes[0]]);
  assert.deepEqual(await search('Lichess TV'), [routes[1]]);
  assert.equal($('[role="group"].feature-strip a').length, 4);
  assert.equal($('.tool-card > .tool-heading > h3').length, 4);
});

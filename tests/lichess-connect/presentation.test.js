import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
import middleware from '../../middleware.js';
import { lichessPresentationResponse } from '../../api/_lib/lichess-presentation.js';

const canonical = 'https://www.caissa-chess.org';
const productionOn = { VERCEL_ENV: 'production', CAISSA_LICHESS_CONNECT_ENABLED: '1' };
const route = (path, env, origin = canonical) => lichessPresentationResponse('GET', new URL(path, origin), env);
const scenarios = [
    ['Production ON on the canonical host', productionOn, canonical, true],
    ['Production OFF', { ...productionOn, CAISSA_LICHESS_CONNECT_ENABLED: '0' }, canonical, false],
    ['Preview even with the canonical hostname', { ...productionOn, VERCEL_ENV: 'preview' }, canonical, false],
    ['Production generated hostname', productionOn, 'https://qa.vercel.app', false],
    ['Unknown environment', { CAISSA_LICHESS_CONNECT_ENABLED: 'true' }, canonical, false]
];

for (const [name, env, origin, indexable] of scenarios) {
    test(name, async () => {
        const response = route('/lichess', env, origin);
        assert.equal(response.status, 200);
        const robots = indexable ? 'index, follow' : 'noindex, follow';
        assert.equal(response.headers.get('x-robots-tag'), robots);
        const $ = load(await response.text());
        assert.equal($('meta[name="robots"]').length, 1);
        assert.equal($('meta[name="robots"]').attr('content'), robots);
        const sitemap = await route('/sitemap.xml', env, origin).text();
        assert.equal(sitemap.includes(`<loc>${canonical}/lichess</loc>`), indexable);
        assert.match(sitemap, /<loc>https:\/\/www\.caissa-chess\.org\/online<\/loc>/u);
    });
}

test('Public metadata and initial HTML are present independently of JavaScript', async () => {
    const response = route('/lichess', productionOn);
    const $ = load(await response.text());
    const title = 'Play Chess on Lichess | CAISSA Lichess Connect';
    assert.equal($('title').text(), title);
    assert.equal($('h1').length, 1);
    assert.equal($('h1').text(), 'CAISSA Lichess Connect');
    assert.equal($('link[rel="canonical"]').attr('href'), canonical + '/lichess');
    assert.equal($('meta[name="description"]').attr('content'), 'Connect your Lichess account and play Rapid, Classical and correspondence chess on CAISSA. Challenge friends, review completed games and download PGN files.');
    for (const key of ['title', 'description', 'url', 'type', 'image']) {
        assert.ok($(`meta[property="og:${key}"]`).attr('content'));
    }
    assert.equal($('meta[name="twitter:card"]').attr('content'), 'summary_large_image');
    const copy = $('main > p.lc-muted').text();
    assert.match(copy, /Connect your Lichess account.+Rapid, Classical or correspondence chess.+challenge friends.+Game History.+PGN files.+Analyze/u);
    assert.equal(route('/lichess?connection=invalid_state', productionOn).headers.get('x-robots-tag'), 'noindex, follow');
    assert.equal(lichessPresentationResponse('HEAD', new URL('/lichess', canonical), productionOn).body, null);
});

test('Rendered Home and Play Hub expose canonical anchors once per surface', async () => {
    const home = load(await route('/', productionOn).text());
    const row = home('#all-tools-groups section:first-child a').map((_, item) => home(item).attr('href')).get();
    assert.deepEqual(row, ['/play', '/online', '/yahoo-classic', '/fics', '/lichess', '/play-online/playchess', '/play-online/fritz']);
    assert.equal(home('.watch-card[href="/lichess"] span').text(), 'Explore Lichess');
    assert.equal(home('.watch-card[href="/fics"] span').text(), 'Explore FICS');
    const hub = load(await route('/play-hub', productionOn).text());
    assert.equal(hub('a[data-play-hub-destination="lichess"][href="/lichess"]').length, 1);
    assert.equal(route('/', {}), undefined);
    assert.equal(route('/play-hub', {}), undefined);
    assert.equal(route('/online', productionOn), undefined);
});

test('Preview crawler and visitor use the same public response and private routes are protected', async () => {
    const url = 'https://caissa-hfx-qa.vercel.app/lichess';
    const visitor = middleware(new Request(url));
    const crawler = middleware(new Request(url, { headers: { 'User-Agent': 'Googlebot' } }));
    assert.equal(visitor.headers.get('x-robots-tag'), 'noindex, follow');
    assert.equal(await visitor.text(), await crawler.text());
    const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
    assert.equal(vercel.headers.find(x => x.source === '/api/lichess/:path*').headers.find(x => x.key === 'X-Robots-Tag').value, 'noindex, nofollow');
    assert.equal(vercel.headers.some(x => x.source === '/lichess' && x.headers.some(h => h.key === 'X-Robots-Tag')), false);
});

test('Lichess navigation and SEO runtime documents regenerate byte for byte', () => {
    const command = spawnSync(process.execPath, ['scripts/build-lichess-presentation.mjs', '--check'], { encoding: 'utf8' });
    assert.equal(command.status, 0, command.stderr);
});

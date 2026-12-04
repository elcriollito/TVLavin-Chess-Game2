import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { load } from 'cheerio';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Playchess gateway has the credited, accessible public embed', () => {
  const page = load(read('playchess.html'));
  const description = 'Play live chess online for free through ChessBase Playchess. Enter as a guest, find an opponent, and start playing in your browser without registration.';
  const title = 'Play Chess Online Free — No Registration | CAISSA';
  assert.equal(page('title').text(), title);
  assert.equal(page('meta[name="description"]').attr('content'), description);
  assert.equal(page('link[rel="canonical"]').attr('href'), 'https://www.caissa-chess.org/play-online/playchess');
  assert.equal(page('meta[property="og:title"]').attr('content'), title);
  assert.equal(page('meta[property="og:description"]').attr('content'), description);
  assert.equal(page('meta[name="twitter:title"]').attr('content'), title);
  assert.equal(page('meta[name="twitter:description"]').attr('content'), description);
  assert.equal(page('h1').length, 1);
  assert.equal(page('h1').text(), 'Play Chess Online Free on Playchess');
  assert.equal(page('.playchess-heading p').text(), 'Play live chess through ChessBase Playchess directly from CAISSA. Enter as a guest without registration and find an opponent on the Playchess network.');
  assert.equal(page('meta[name="keywords"]').length, 0);
  assert.doesNotMatch(page('meta[name="robots"]').attr('content') || '', /noindex/i);
  assert.equal(page('head iframe').length, 0);
  assert.equal(page('iframe').attr('src'), 'https://play.chessbase.com/en/Play');
  assert.match(page('iframe').attr('title'), /Playchess guest chess board/i);
  assert.match(page('.playchess-disclosure').text(), /operated by ChessBase GmbH/i);
  assert.match(page('.playchess-fallback').text(), /could not be displayed/i);
  assert.equal(page('a[href="https://play.chessbase.com/en/Play"]').length, 3);
  assert.equal(page('.playchess-mobile-disclosure').is('details'), true);
  assert.match(page('.playchess-mobile-disclosure').text(), /operated by ChessBase GmbH/i);
  assert.equal(page('.playchess-banner a').attr('href'), '/online');
  assert.match(page('.playchess-banner').text(), /official CAISSA and community tournaments/);
  assert.doesNotMatch(page('.playchess-banner').text(), /weekly|countdown|register now/i);
});

test('Playchess is isolated to its route and appears once in navigation', () => {
  const window = {};
  vm.runInNewContext(read('js/caissa-primary-navigation.js'), { window, document: { querySelectorAll: () => [] } });
  const matches = window.CaissaPrimaryNavigation.inventory.all.filter(item => item.label === 'Playchess');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].route, '/play-online/playchess');
  assert.equal(window.CaissaPrimaryNavigation.inventory.all.filter(item => item.label === 'Playchess Guest').length, 0);
  assert.equal((read('playchess.html').match(/play\.chessbase\.com/g) || []).length > 0, true);
  for (const path of ['play-v2-unavailable.html', 'yahoo-classic.html', 'index.html']) {
    assert.doesNotMatch(read(path), /play\.chessbase\.com/i, `${path} must not load Playchess`);
  }
  const vercel = JSON.parse(read('vercel.json'));
  assert.ok(vercel.rewrites.some(rule => rule.source === '/play-online/playchess' && rule.destination === '/playchess.html'));
  assert.match(read('server.js'), /pathname === '\/play-online\/playchess'/);
  assert.equal((read('public/sitemap.xml').match(/<loc>https:\/\/www\.caissa-chess\.org\/play-online\/playchess<\/loc>/g) || []).length, 1);
});

test('gateway CSS maximizes width without page-level horizontal overflow', () => {
  const css = read('css/playchess.css');
  assert.match(css, /width:\s*min\(100%, 1440px\)/);
  assert.match(css, /overflow-x:\s*hidden/);
  assert.match(css, /\.playchess-embed-shell iframe[\s\S]*width:\s*100%[\s\S]*height:\s*100%/);
  assert.match(css, /@media \(max-width: 800px\)/);
  assert.match(css, /@media \(max-width: 480px\)/);
  assert.match(css, /transform:\s*translateX\(-24px\) scale\(1\.15\)/);
  assert.match(css, /height:\s*86\.9566%/);
  assert.match(css, /height:\s*clamp\([\s\S]*?680px,[\s\S]*?100dvh - 124px[\s\S]*?760px/);
  assert.match(css, /@media \(max-width:\s*480px\)[\s\S]*?height:\s*clamp\(540px,\s*calc\(100vw \+ 150px\),\s*630px\)/);
  assert.match(css, /\.playchess-mobile-disclosure\s*\{[\s\S]*?display:\s*block/);
});

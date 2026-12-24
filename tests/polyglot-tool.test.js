import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { load } from 'cheerio';
import { Chess } from '../assets/vendor/chess.js/chess-1.4.0.esm.js';
import {
  buildPolyglotBookFromPgn,
  sanitizeBaseFileName,
  validatePgnMetadata
} from '../api/_lib/polyglot-builder.js';
import {
  buildPolyglotBookFromText,
  encodePolyglotMove,
  polyglotKeyFromFen
} from '../js/polyglot-core.js';

const root = path.resolve(import.meta.dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const canonical = 'https://www.caissa-chess.org/tools/polyglot';
const title = 'Free PGN to Polyglot BIN Converter | CAISSA Chess';
const description = 'Create a Polyglot BIN opening book from PGN files free in your browser. Private on-device conversion, progress, cancellation and no account required.';

function catalogs() {
  const document = { documentElement: { lang: 'en' }, querySelectorAll: () => [], addEventListener() {} };
  const window = {
    document, navigator: { languages: ['en-US'], language: 'en-US' },
    localStorage: { getItem: () => null, setItem() {} }, dispatchEvent() {}, CustomEvent: class CustomEvent {}
  };
  vm.runInNewContext(read('js/caissa-i18n.js'), { window, document });
  return window.CaissaI18n.catalogs;
}

function expansionCatalogs() {
  const document = { documentElement: { lang: 'en' }, querySelectorAll: () => [] };
  const window = { document, CaissaI18n: { getLocale: () => 'en' } };
  vm.runInNewContext(read('js/caissa-expansion-i18n.js'), { window, document, URL });
  return window.CaissaExpansionI18n.catalogs;
}

test('Polyglot page exposes unique aligned metadata and valid structured data', () => {
  const $ = load(read('polyglot.html'));
  const schemas = $('script[type="application/ld+json"]').toArray().map(node => JSON.parse($(node).text()));

  assert.equal($('title').length, 1);
  assert.equal($('title').text(), title);
  assert.ok(title.length < 60);
  assert.equal($('meta[name="description"]').attr('content'), description);
  assert.ok(description.length >= 145 && description.length <= 160);
  assert.equal($('link[rel="canonical"]').attr('href'), canonical);
  assert.equal($('meta[property="og:title"]').attr('content'), title);
  assert.equal($('meta[property="og:description"]').attr('content'), description);
  assert.equal($('meta[property="og:url"]').attr('content'), canonical);
  assert.equal($('meta[name="twitter:title"]').attr('content'), title);
  assert.equal($('meta[name="twitter:description"]').attr('content'), description);
  assert.deepEqual(schemas.map(schema => schema['@type']), ['WebApplication', 'BreadcrumbList']);
  assert.equal(schemas[0].url, canonical);
  assert.equal(schemas[1].itemListElement.at(-1).item, canonical);
});

test('Polyglot page provides one H1, accurate guidance and crawlable related links', () => {
  const $ = load(read('polyglot.html'));
  const visibleText = $('body').text().replace(/\s+/g, ' ').trim();
  const headings = $('.poly-education h2').toArray().map(node => $(node).text().trim());

  assert.equal($('h1').length, 1);
  assert.equal($('h1').text().trim(), 'Polyglot Opening Book Creator');
  assert.match($('.poly-intro').text(), /Polyglot BIN opening book/);
  assert.match($('.poly-intro').text(), /without uploading/);
  assert.deepEqual(headings, [
    'What Is a Polyglot Opening Book?',
    'What Is a BIN File?',
    'PGN vs Polyglot BIN',
    'How to Use the CAISSA Polyglot Tool',
    'Important Compatibility Notes'
  ]);
  for (const href of ['/opening-database', '/eco', '/blog']) {
    assert.equal($(`.poly-related a[href="${href}"]`).length, 1);
  }
  assert.equal($('.poly-reader-card a[href="/tools/polyglot-reader"]').length, 1);
  assert.equal($('.poly-related a[href="/tools/polyglot-reader"]').length, 0);
  assert.match($('.poly-reader-card').text(), /Your file stays on your device/);
  assert.match(visibleText, /does not analyze positions or replace an engine/);
  assert.match(visibleText, /not uploaded to CAISSA/);
  assert.match(visibleText, /recursive variations are excluded/);
  assert.equal($('#normalize').length, 0, 'page must not expose a no-op weight option');
  assert.doesNotMatch(visibleText, /works with every chess engine|official Polyglot implementation|guaranteed tournament-ready|convert any PGN/i);
});

test('Polyglot Help is one independent sibling and every core form control remains in the tool column', () => {
  const $ = load(read('polyglot.html'));
  const workspace = $('.polyglot-workspace');
  const tool = workspace.children('.polyglot-tool-column');
  const help = workspace.children('.polyglot-help-column');

  assert.equal(workspace.length, 1);
  assert.equal(tool.length, 1);
  assert.equal(help.length, 1);
  assert.equal($('.poly-education').length, 1);
  assert.equal(tool.find('.poly-education').length, 0, 'Help must not return below the tool');
  assert.equal(help.find('.poly-education').length, 1);
  for (const id of ['polyForm', 'pgnFile', 'maxPly', 'minCount', 'side', 'generateBtn', 'cancelBtn', 'buildProgress', 'buildLog', 'downloadOutputBtn']) {
    assert.equal(tool.find(`#${id}`).length, 1, id);
  }
  assert.equal($('#buildLog').attr('role'), 'log');
  assert.equal($('#buildLog').attr('aria-live'), 'polite');
});

test('Polyglot layout uses bounded grid columns and a container-driven stacked fallback', () => {
  const css = read('css/polyglot-tool.css');
  assert.match(css, /\.polyglot-workspace\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /grid-template-columns:\s*minmax\(0,\s*2fr\)\s*minmax\(320px,\s*0\.92fr\)/);
  assert.match(css, /container-type:\s*inline-size/);
  assert.match(css, /@container\s*\(max-width:\s*880px\)[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(css, /overflow-x:\s*clip/);
  assert.doesNotMatch(css, /\.polyglot-help-column[^}]*position:\s*(?:absolute|fixed)/s);
});

test('Polyglot page and dynamic states have exact EN ES PT catalog parity', () => {
  const values = catalogs();
  const keys = Object.fromEntries(['en', 'es', 'pt'].map(locale => [locale, Object.keys(values[locale]).sort()]));
  assert.equal(keys.en.length, 885);
  assert.deepEqual(keys.es, keys.en);
  assert.deepEqual(keys.pt, keys.en);
  const polyglotKeys = keys.en.filter(key => key.startsWith('polyglot.'));
  assert.equal(polyglotKeys.length, 69);
  for (const key of polyglotKeys) {
    for (const locale of ['en', 'es', 'pt']) assert.ok(values[locale][key], `${locale}:${key}`);
  }
  assert.equal(values.es['polyglot.generate'], 'Generar libro de aperturas');
  assert.equal(values.pt['polyglot.generate'], 'Gerar livro de aberturas');
  assert.match(values.pt['polyglot.bookCopy'], /Polyglot/);

  const expansion = expansionCatalogs();
  const expansionKeys = Object.fromEntries(['en', 'es', 'pt'].map(locale => [locale, Object.keys(expansion[locale]).sort()]));
  assert.deepEqual(expansionKeys.es, expansionKeys.en);
  assert.deepEqual(expansionKeys.pt, expansionKeys.en);
  assert.ok(expansionKeys.en.some(key => key.startsWith('downloads.')));
  assert.ok(expansionKeys.en.includes('polyglot.progress.stats'));
});

test('Polyglot client localizes live logs, errors, result summary, metadata, and busy state', () => {
  const source = read('js/polyglot-tool.js');
  for (const token of ['i18n?.subscribe', 'renderLog()', 'renderOutputSummary()', 'localizeBuildError', 'polyglot.log.buildFailed', 'polyglot.outputSummary']) {
    assert.match(source, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), token);
  }
  assert.match(source, /generateBtn\.disabled = pending/);
  assert.match(source, /generateBtn\.setAttribute\('aria-busy'/);
  assert.match(source, /file\.stream\(\)\.getReader\(\)/);
  assert.match(source, /new Worker\('\/js\/polyglot-worker\.js/);
  assert.doesNotMatch(source, /fetch\(['"]\/api\/polyglot\/build/);
});

test('Polyglot route is represented once in sitemap and reciprocal link is present', () => {
  const sitemap = read('public/sitemap.xml');
  const matches = sitemap.match(/<loc>https:\/\/www\.caissa-chess\.org\/tools\/polyglot<\/loc>/g) || [];
  const openingDatabase = load(read('opening-database.html'));
  const server = read('server.js');

  assert.equal(matches.length, 1);
  assert.ok(!sitemap.includes('<loc>https://www.caissa-chess.org/tools/polyglot/</loc>'));
  assert.ok(!sitemap.includes('/tools/polyglot?'));
  assert.equal(openingDatabase('a[href="/tools/polyglot"]').length, 1);
  assert.match(read('public/robots.txt'), /User-agent:\s*\*\s*[\r\n]+Allow:\s*\//);
  assert.match(server, /pathname === '\/tools\/polyglot'/);
});

test('Polyglot title and description are unique across repository HTML', () => {
  const matches = { title: [], description: [] };
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.name.endsWith('.html')) {
        const $ = load(fs.readFileSync(absolute, 'utf8'));
        if ($('title').text() === title) matches.title.push(path.relative(root, absolute));
        if ($('meta[name="description"]').attr('content') === description) matches.description.push(path.relative(root, absolute));
      }
    }
  };
  walk(root);

  assert.deepEqual(matches.title, ['polyglot.html']);
  assert.deepEqual(matches.description, ['polyglot.html']);
});

test('Polyglot builder creates sorted standard 16-byte entries from PGN', () => {
  const pgn = `[Event "King Pawn"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0\n\n[Event "Queen Pawn"]\n[Result "1/2-1/2"]\n\n1. d4 d5 2. c4 e6 1/2-1/2`;
  const { buffer, summary } = buildPolyglotBookFromPgn(pgn, {
    maxPly: 4,
    minCount: 1,
    side: 'both'
  });

  assert.equal(summary.gamesParsed, 2);
  assert.equal(buffer.length, summary.entriesWritten * 16);
  assert.ok(summary.entriesWritten > 0);

  const entries = [];
  for (let offset = 0; offset < buffer.length; offset += 16) {
    entries.push({
      key: buffer.readBigUInt64BE(offset),
      move: buffer.readUInt16BE(offset + 8),
      weight: buffer.readUInt16BE(offset + 10),
      learn: buffer.readUInt32BE(offset + 12)
    });
  }
  for (let index = 1; index < entries.length; index += 1) {
    assert.ok(
      entries[index - 1].key < entries[index].key
        || (entries[index - 1].key === entries[index].key && entries[index - 1].move <= entries[index].move)
    );
  }
  assert.ok(entries.every(entry => entry.weight >= 1 && entry.learn === 0));
  assert.ok(entries.some(entry => entry.key === 0x463b96181691fc9cn), 'standard starting-position key missing');
});

test('Polyglot builder rejects invalid metadata and unusable PGN', () => {
  assert.deepEqual(validatePgnMetadata('games.pgn', 'application/x-chess-pgn'), { ok: true });
  assert.equal(validatePgnMetadata('games.txt', 'text/plain').ok, false);
  assert.equal(validatePgnMetadata('games.pgn', 'image/png').ok, false);
  assert.equal(sanitizeBaseFileName('My Tournament Games.PGN'), 'my-tournament-games');
  assert.throws(() => buildPolyglotBookFromPgn('not a chess game'), /Could not parse any valid PGN games/);
});

test('Polyglot hashes match independent canonical vectors including en passant and castling', () => {
  const vectors = [
    ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 0x463b96181691fc9cn],
    ['rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2', 0x0844931a6ef4b9a0n],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 0xfda239cc692a6053n],
    ['rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3', 0x22a48b5a8e47ff78n]
  ];
  for (const [fen, expected] of vectors) assert.equal(polyglotKeyFromFen(fen), expected, fen);
  assert.notEqual(vectors.at(-1)[1], polyglotKeyFromFen(vectors.at(-1)[0].replace(' f6 ', ' - ')));
});

const moveEncodingCastleFen = 'r3k2r/8/8/8/8/8/8/R3K2R';
const moveEncodingVectors = [
  [`${moveEncodingCastleFen} w KQkq - 0 1`, 'O-O', 0x0107, 'k'],
  [`${moveEncodingCastleFen} w KQkq - 0 1`, 'O-O-O', 0x0100, 'q'],
  [`${moveEncodingCastleFen} b KQkq - 0 1`, 'O-O', 0x0f3f, 'k'],
  [`${moveEncodingCastleFen} b KQkq - 0 1`, 'O-O-O', 0x0f38, 'q'],
  ['7k/8/8/8/8/8/8/K3R3 w - - 0 1', 'Rg1', 0x0106],
  ['1rbqkbnr/2p1pp2/p2p3p/1p4p1/P2n2P1/1PPP1P2/1B2PK1P/RN2QBNR w k - 2 11', 'Qc1', 0x0102],
  ['r1b1q2r/pp1kppbp/n5pn/P1pp4/3P4/1P3PPP/1BPKP1B1/RN1Q2NR b - - 2 11', 'Qg8', 0x0f3e],
  ['1n2qb1r/1p2p1pp/r2pNnk1/p1p2p2/2P1P3/P7/1P1P1PPP/RNBQKBR1 b Q - 2 11', 'Qc8', 0x0f3a],
  ['7k/8/8/8/8/8/K7/2n1R3 w - - 0 1', 'Rxc1', 0x0102],
  ['4q3/k7/8/8/8/8/8/K7 b - - 0 1', 'Qf8', 0x0f3d],
  ['7k/8/8/8/8/8/8/4K3 w - - 0 1', 'Kf1', 0x0105],
  ['k7/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'exd6', 0x092b],
  ['1r5k/P7/8/8/8/8/8/7K w - - 0 1', 'axb8=N', 0x1c39]
];

for (const [index, piece] of [...'NBRQ'].entries()) {
  const promotion = (index + 1) << 12;
  moveEncodingVectors.push(
    ['7k/P7/8/8/8/8/8/7K w - - 0 1', `a8=${piece}`, 0x0c38 | promotion],
    ['k7/8/8/8/8/8/7p/K7 b - - 0 1', `h1=${piece}`, 0x03c7 | promotion]
  );
}

for (const [fen, san, expected, castle] of moveEncodingVectors) {
  const [, side, , , , moveNumber] = fen.split(' ');
  test(`Polyglot move encoding: ${san} (${fen})`, () => {
    const move = new Chess(fen).move(san);
    assert.equal(move.isKingsideCastle(), castle === 'k');
    assert.equal(move.isQueensideCastle(), castle === 'q');
    assert.equal(encodePolyglotMove(move), expected);

    const pgn = `[Event "Encoding vector"]\n[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n${moveNumber}${side === 'w' ? '.' : '...'} ${san} *`;
    const { buffer, summary } = buildPolyglotBookFromPgn(pgn);
    assert.equal(summary.gamesParsed, 1);
    assert.equal(buffer.length, 16);
    assert.equal(buffer.readBigUInt64BE(0), polyglotKeyFromFen(fen));
    assert.equal(buffer.readUInt16BE(8), expected);
  });
}

test('Polyglot move encoding preserves ordinary coordinate-only input', () => {
  assert.equal(encodePolyglotMove({ from: 'e1', to: 'g1' }), 0x0106);
  assert.equal(encodePolyglotMove({ from: 'e8', to: 'c8' }), 0x0f3a);
  assert.equal(encodePolyglotMove({ from: 'a7', to: 'a8', promotion: 'q' }), 0x4c38);
});

test('Polyglot move encoding keeps two legal queen destinations separate', () => {
  const fen = '4q3/k7/8/8/8/8/8/K7 b - - 0 1';
  const pgn = ['Qg8', 'Qh8'].map(san =>
    `[Event "${san}"]\n[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n1... ${san} *`
  ).join('\n\n');
  const { buffer } = buildPolyglotBookFromPgn(pgn);
  assert.equal(buffer.toString('hex'), '5efe98c40dff8ef20f3e0001000000005efe98c40dff8ef20f3f000100000000');
  assert.throws(() => buildPolyglotBookFromPgn(pgn, { minCount: 2 }), /No opening moves matched/);
});

const pinnedEnPassantFen = 'k3r3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
const withoutEnPassantFen = pinnedEnPassantFen.replace(' d6 ', ' - ');

function enPassantFixture(name, fen, moves) {
  const setup = fen ? `[SetUp "1"]\n[FEN "${fen}"]\n` : '';
  return `[Event "${name}"]\n${setup}[Result "*"]\n\n${moves} *\n`;
}

// Keys and raw moves were checked independently against python-chess 1.11.2.
const enPassantVectors = [
  ['pinned white pawn from FEN', pinnedEnPassantFen, '1. Kd2', 0x010b, 0xfc93a44181d50f4en],
  ['same position without EP', withoutEnPassantFen, '1. Kd2', 0x010b, 0xe00a7a92bd6d9fefn],
  ['double push in an ordinary game', null,
    '1. e4 e6 2. d4 a6 3. d5 exd5 4. e5 Qe7 5. Nf3 f5 6. Be2', 0x014c, 0x03fc2c37d6016d53n],
  ['pinned black pawn', '4k3/8/8/8/3Pp3/8/8/K3R3 b - d3 0 1', '1... Kd7', 0x0f33, 0x4176920b68c381a2n],
  ['capture would expose a rank', '4k3/8/8/r4pPK/8/8/8/8 w - f6 0 1', '1. Kh4', 0x09df, 0xfd34ddd2bd44a07en],
  ['double push gives discovered check', 'k6b/6p1/8/7P/8/8/8/K7 b - - 0 1',
    '1... g5 2. Kb1', 0x0001, 0x4a5b0b13450a79ebn],
  ['legal capture', 'k7/8/8/3pP3/8/8/8/4K3 w - d6 0 1', '1. exd6', 0x092b, 0x83ef67d5a176aa0bn],
  ['no adjacent pawn', 'k7/8/8/3p4/8/8/8/4K3 w - d6 0 1', '1. Kd2', 0x010b, 0x81668b978269b32en],
  ['two adjacent pawns with one legal capture', 'k3r3/8/8/2PpP3/8/8/8/4K3 w - d6 0 1',
    '1. cxd6', 0x08ab, 0xc59dfbf5ccd41b05n],
  ['a-file target', '7k/8/8/pP6/8/8/8/4K3 w - a6 0 1', '1. bxa6', 0x0868, 0x3dddc3732a92a925n],
  ['h-file target', 'k7/8/8/6Pp/8/8/8/4K3 w - h6 0 1', '1. gxh6', 0x09af, 0xd9539199e0d0c20dn]
];

for (const [name, fen, moves, rawMove, key] of enPassantVectors) {
  test(`Polyglot en passant PGN-to-BIN: ${name}`, () => {
    const pgn = enPassantFixture(name, fen, moves);
    const { buffer, summary } = buildPolyglotBookFromPgn(pgn, { maxPly: 20, minCount: 1 });
    const keys = [];
    assert.equal(summary.gamesParsed, 1);
    assert.equal(summary.gamesSkipped, 0);
    for (let offset = 0; offset < buffer.length; offset += 16) {
      if (buffer.readUInt16BE(offset + 8) !== rawMove) continue;
      keys.push(buffer.readBigUInt64BE(offset));
      assert.equal(buffer.readUInt16BE(offset + 10), 1);
      assert.equal(buffer.readUInt32BE(offset + 12), 0);
    }
    assert.deepEqual(keys, [key]);
  });
}

test('Polyglot en passant distinguishes equal layouts when weighting and filtering', () => {
  const pgn = enPassantFixture('Pinned', pinnedEnPassantFen, '1. Kd2') + '\n'
    + enPassantFixture('No target', withoutEnPassantFen, '1. Kd2');
  const { buffer } = buildPolyglotBookFromPgn(pgn, { minCount: 1 });
  assert.equal(buffer.toString('hex'), 'e00a7a92bd6d9fef010b000100000000fc93a44181d50f4e010b000100000000');
  assert.throws(() => buildPolyglotBookFromPgn(pgn, { minCount: 2 }), /No opening moves matched/);
});

test('Polyglot en passant hashing does not make a pinned capture legal', () => {
  const illegal = enPassantFixture('Illegal capture', pinnedEnPassantFen, '1. exd6');
  const valid = enPassantFixture('Legal king move', pinnedEnPassantFen, '1. Kd2');
  const { buffer, summary } = buildPolyglotBookFromPgn(illegal + '\n' + valid);
  assert.equal(summary.gamesParsed, 1);
  assert.equal(summary.gamesSkipped, 1);
  assert.equal(buffer.toString('hex'), 'fc93a44181d50f4e010b000100000000');
});

test('streaming PGN parser uses arbitrary headers, FEN starts, CRLF, comments, NAGs and main lines', () => {
  const pgn = '[Site "No Event header"]\r\n[SetUp "1"]\r\n[FEN "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"]\r\n\r\n1. O-O $1 {main} (1. O-O-O?!) 1... O-O-O *';
  const result = buildPolyglotBookFromText(pgn, { maxPly: 2 });
  assert.equal(result.summary.gamesParsed, 1);
  assert.equal(result.summary.gamesSkipped, 0);
  assert.equal(result.summary.movesUsed, 2);
  assert.equal(result.buffer.byteLength, 32);
  const view = new DataView(result.buffer);
  const keys = [];
  for (let offset = 0; offset < result.buffer.byteLength; offset += 16) {
    keys.push(view.getBigUint64(offset, false));
  }
  assert.ok(keys.includes(0xfda239cc692a6053n));
});

test('legacy server build endpoint is a no-upload 410 tombstone', () => {
  const source = read('api/polyglot/build.js');
  assert.match(source, /status\(410\)/);
  assert.match(source, /private on-device converter/);
  assert.doesNotMatch(source, /readJsonBody|buildPolyglotBookFromPgn|Buffer\.concat/);
  const localServer = read('server.js');
  assert.match(localServer, /pathname === '\/api\/polyglot\/build'/);
  assert.match(localServer, /req\.method !== 'POST'[\s\S]*?res\.writeHead\(405\)/);
  assert.match(localServer, /res\.writeHead\(410\)/);
});

test('browser worker independently enforces the tested input byte ceiling', () => {
  const worker = read('js/polyglot-worker.js');
  assert.match(worker, /const MAX_PGN_BYTES = 25 \* 1024 \* 1024/);
  assert.match(worker, /bytesProcessed > MAX_PGN_BYTES/);
  assert.match(worker, /error\.code = 'PGN_TOO_LARGE'/);
});

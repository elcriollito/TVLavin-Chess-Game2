import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BlobBook, enumerateBookLines } from '../src/core/index.js';
import { Chess } from 'chess.js';
import { polyglotKeyFromFen } from '../src/core/fen-zobrist.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

async function fixtureBook(name, options = {}) {
  const bytes = await readFile(new URL(`./fixtures/book-lines/${name}.bin`, import.meta.url));
  const book = new BlobBook(new Blob([bytes]), { pageBytes: options.pageBytes ?? 64, maxPages: 4 });
  book.setOrdering('sorted');
  return book;
}

async function relativeFixtureBook(relativePath, options = {}) {
  const bytes = await readFile(new URL(relativePath, import.meta.url));
  const book = new BlobBook(new Blob([bytes]), { pageBytes: options.pageBytes ?? 64, maxPages: 4 });
  book.setOrdering('sorted');
  return book;
}

function branchingBook(branches = 4, depth = 3) {
  const square = value => (Number(value[1]) - 1) * 8 + value.charCodeAt(0) - 97;
  const rows = [];
  const visit = (chess, ply) => {
    if (ply >= depth) return;
    for (const move of chess.moves({ verbose: true }).slice(0, branches)) {
      rows.push({ key: polyglotKeyFromFen(chess.fen()), rawMove: square(move.to) | (square(move.from) << 6) });
      const next = new Chess(chess.fen());
      next.move(move);
      visit(next, ply + 1);
    }
  };
  visit(new Chess(START_FEN), 0);
  rows.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : left.rawMove - right.rawMove);
  const bytes = new ArrayBuffer(rows.length * 16);
  const view = new DataView(bytes);
  rows.forEach((row, index) => {
    const offset = index * 16;
    view.setBigUint64(offset, row.key, false);
    view.setUint16(offset + 8, row.rawMove, false);
    view.setUint16(offset + 10, 100, false);
    view.setUint32(offset + 12, 0, false);
  });
  const book = new BlobBook(new Blob([bytes]));
  book.setOrdering('sorted');
  return book;
}

test('reconstructs two deterministic Book Lines from distinct openings', async () => {
  const book = await fixtureBook('two-distinct-openings');
  const first = await enumerateBookLines(book, START_FEN);
  const repeated = await enumerateBookLines(book, START_FEN);

  assert.deepEqual(first.lines.map(line => line.san), [
    'd4 d5 c4 e6 Nc3 Nf6',
    'e4 e5 Nf3 Nc6 Bb5 a6',
  ]);
  assert.deepEqual(repeated, first);
  assert.equal(first.hasMore, false);
  assert.match(first.note, /reconstructed variants/i);
  assert.match(first.note, /not original PGN games/i);
  assert.ok(book.metrics().maxSliceBytes <= 64, 'enumeration must use bounded Blob slices');
});

test('reconstructs both branches when source games share an opening', async () => {
  const book = await fixtureBook('two-shared-opening');
  const result = await enumerateBookLines(book, START_FEN);

  assert.deepEqual(result.lines.map(line => line.san), [
    'e4 e5 Nf3 Nc6 Bb5 a6',
    'e4 e5 Nf3 Nf6 Nxe5 d6',
  ]);
  assert.equal(result.lines[0].moves[0].weight, 2);
  assert.equal(result.lines[1].moves[3].choiceMode, 'alternative');
});

test('supports demand pagination without loading the full BIN into memory', async () => {
  const book = await fixtureBook('two-distinct-openings', { pageBytes: 32 });
  const page1 = await enumerateBookLines(book, START_FEN, { limit: 1, offset: 0 });
  const page2 = await enumerateBookLines(book, START_FEN, { limit: 1, offset: 1 });

  assert.equal(page1.lines.length, 1);
  assert.equal(page1.lines[0].rank, 1);
  assert.equal(page1.hasMore, true);
  assert.equal(page2.lines.length, 1);
  assert.equal(page2.lines[0].rank, 2);
  assert.equal(page2.hasMore, false);
  assert.ok(book.metrics().maxSliceBytes <= 32);
});

test('node-budget truncation never advertises an empty next page', async () => {
  const book = branchingBook();
  const first = await enumerateBookLines(book, START_FEN, { limit: 50, maxNodes: 64 });
  assert.ok(first.lines.length > 0 && first.lines.length <= 50);
  assert.equal(first.nodeLimitReached, true);
  assert.equal(first.truncated, true);
  assert.equal(first.hasMore, false);

  const exhausted = await enumerateBookLines(book, START_FEN, { limit: 50, offset: first.lines.length, maxNodes: 64 });
  assert.equal(exhausted.lines.length, 0);
  assert.equal(exhausted.truncated, true);
  assert.equal(exhausted.hasMore, false);
});

test('enforces the configured depth bound independently of playback', async () => {
  const book = await fixtureBook('two-shared-opening');
  const result = await enumerateBookLines(book, START_FEN, { maxDepth: 3 });

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].san, 'e4 e5 Nf3');
  assert.equal(result.lines[0].terminal, 'depth-limit');
});

test('rejects an invalid root FEN before querying the book', async () => {
  const book = await fixtureBook('two-distinct-openings');
  await assert.rejects(
    enumerateBookLines(book, 'not-a-fen'),
    error => error.code === 'INVALID_FEN' && /Invalid FEN/.test(error.message),
  );
});

test('stops a repeated position as a cycle instead of enumerating forever', async () => {
  const book = await relativeFixtureBook('./fixtures/navigation-cycle.bin');
  const result = await enumerateBookLines(book, START_FEN);

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].terminal, 'cycle');
  assert.equal(result.lines[0].plyCount, 4);
  assert.ok(result.nodesVisited < 10);
});

test('a one-color book stops where the missing reply begins', async () => {
  const book = await relativeFixtureBook('../../corpus/fixtures/valid_initial_alternatives.bin');
  const result = await enumerateBookLines(book, START_FEN);

  assert.equal(result.lines.length, 3);
  assert.ok(result.lines.every(line => line.plyCount === 1 && line.terminal === 'book-end'));
});

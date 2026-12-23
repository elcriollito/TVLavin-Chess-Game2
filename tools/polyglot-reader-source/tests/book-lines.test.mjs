import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BlobBook, enumerateBookLines } from '../src/core/index.js';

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

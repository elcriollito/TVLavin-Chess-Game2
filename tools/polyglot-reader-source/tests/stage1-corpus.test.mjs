import test from 'node:test';
import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BlobBook, queryFen, validateStructure } from '../src/core/index.js';

const corpusRoot = fileURLToPath(new URL('../../corpus/', import.meta.url));
const expected = JSON.parse(await readFile(new URL('../../corpus/expected-results.json', import.meta.url), 'utf8'));

const expectedStatus = item => {
  const value = item.expected.structural.toLowerCase();
  if (value === 'warning') return 'warning';
  if (value === 'fail') return 'fail';
  return item.expected.issues?.length ? 'warning' : 'pass';
};

for (const item of expected.files) {
  test(`corpus: ${item.file}`, async () => {
    const blob = await openAsBlob(`${corpusRoot}fixtures/${item.file}`);
    const result = await validateStructure(blob, { chunkBytes: item.bytes > 1024 * 1024 ? 1024 * 1024 : 31, sha256: true });
    assert.equal(result.status, expectedStatus(item));
    assert.equal(result.fileBytes, item.bytes);
    assert.equal(result.recordCount, item.records_floor);
    assert.equal(result.sha256, item.sha256);
    for (const issue of item.expected.issues ?? []) assert.ok(result.issueCounts[issue] > 0, `${issue} missing`);
    if (item.expected.structural === 'PASS' && item.file !== 'valid_opaque_key.bin') assert.equal(result.ordering, 'sorted');
  });
}

test('real castling and ordinary e1-g1 coordinates remain distinct', async () => {
  const item = expected.files.find(entry => entry.file === 'valid_special_moves.bin');
  const blob = await openAsBlob(`${corpusRoot}fixtures/${item.file}`);
  const book = new BlobBook(blob);
  book.setOrdering('sorted');
  const rows = new Map(item.expected.positions.map(position => [position.label, position]));

  const castling = await queryFen(book, rows.get('real_castling').fen);
  assert.equal(castling.entries.length, 1);
  assert.equal(castling.entries[0].rawMove, 263);
  assert.equal(castling.entries[0].contextual.uci, 'e1g1');
  assert.equal(castling.entries[0].contextual.isCastling, true);

  const ordinary = await queryFen(book, rows.get('ordinary_castling_coordinates').fen);
  assert.equal(ordinary.entries.length, 1);
  assert.equal(ordinary.entries[0].rawMove, 262);
  assert.equal(ordinary.entries[0].contextual.uci, 'e1g1');
  assert.equal(ordinary.entries[0].contextual.isCastling, false);
});

test('en passant and promotion are legal in their supplied FEN contexts', async () => {
  const item = expected.files.find(entry => entry.file === 'valid_special_moves.bin');
  const blob = await openAsBlob(`${corpusRoot}fixtures/${item.file}`);
  const book = new BlobBook(blob);
  book.setOrdering('sorted');
  const ep = item.expected.positions.find(position => position.label === 'en_passant');
  const promotion = item.expected.positions.find(position => position.label === 'promotion');
  const epResult = await queryFen(book, ep.fen);
  const promotionResult = await queryFen(book, promotion.fen);
  assert.equal(epResult.entries[0].contextual.isEnPassant, true);
  assert.equal(epResult.entries[0].contextual.uci, 'e5d6');
  assert.equal(promotionResult.entries[0].contextual.uci, 'a7a8q');
  assert.equal(promotionResult.entries[0].contextual.status, 'legal');
});

test('initial alternatives are deterministic and retain raw weights', async () => {
  const blob = await openAsBlob(`${corpusRoot}fixtures/valid_initial_alternatives.bin`);
  const book = new BlobBook(blob);
  book.setOrdering('sorted');
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const first = await queryFen(book, fen);
  const second = await queryFen(book, fen);
  const simplify = result => result.entries.map(entry => [entry.contextual.uci, entry.weight, entry.bookShare]);
  assert.deepEqual(simplify(first), simplify(second));
  assert.deepEqual(new Map(first.entries.map(entry => [entry.contextual.uci, entry.weight])), new Map([['c2c4', 25], ['d2d4', 50], ['e2e4', 100]]));
});

test('unsorted diagnosis is structural and blocks binary search without pretending to repair', async () => {
  const blob = await openAsBlob(`${corpusRoot}fixtures/unsorted_keys.bin`);
  const structure = await validateStructure(blob);
  assert.equal(structure.status, 'fail');
  assert.equal(structure.ordering, 'unsorted');
  const book = new BlobBook(blob);
  book.setOrdering(structure.ordering);
  await assert.rejects(() => book.queryKey(0n), error => error.code === 'UNSORTED_BOOK');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BlobBook, validateStructure } from '../src/core/index.js';

const fixture = fileURLToPath(new URL('../../corpus/fixtures/large_sorted_16m.bin', import.meta.url));

test('large sorted query uses bounded page reads and returns the expected index', async () => {
  const blob = await openAsBlob(fixture);
  const book = new BlobBook(blob, { pageBytes: 64 * 1024, maxPages: 8 });
  book.setOrdering('sorted');
  const first = await book.queryKey(1_000_000n);
  const second = await book.queryKey(1_000_000n);
  assert.equal(first.firstIndex, 1_000_000);
  assert.equal(first.entries.length, 1);
  assert.deepEqual(first.entries.map(entry => [entry.keyHex, entry.rawMove, entry.weight, entry.learn]), second.entries.map(entry => [entry.keyHex, entry.rawMove, entry.weight, entry.learn]));
  const metrics = book.metrics();
  assert.ok(metrics.maxSliceBytes <= 64 * 1024);
  assert.ok(metrics.bytesRead < blob.size / 8, `read ${metrics.bytesRead} of ${blob.size}`);
});

test('large structural scan never requests the whole Blob', async () => {
  const blob = await openAsBlob(fixture);
  const result = await validateStructure(blob, { chunkBytes: 1024 * 1024 });
  assert.equal(result.status, 'pass');
  assert.equal(result.recordCount, 1_048_576);
  assert.ok(result.metrics.maxSliceBytes <= 1024 * 1024);
  assert.ok(result.metrics.peakParseBufferBytes <= 1024 * 1024 + 15);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRawMove, decodeRecord } from '../src/core/index.js';

test('decodes a big-endian 16-byte record without losing uint64 precision', () => {
  const bytes = Uint8Array.from([
    0x46, 0x3b, 0x96, 0x18, 0x16, 0x91, 0xfc, 0x9c,
    0x03, 0x1c, 0x00, 0x64, 0x12, 0x34, 0x56, 0x78,
  ]);
  const record = decodeRecord(bytes);
  assert.equal(record.keyHex, '463b96181691fc9c');
  assert.equal(record.rawMove, 796);
  assert.equal(record.move.rawUci, 'e2e4');
  assert.equal(record.weight, 100);
  assert.equal(record.learn, 0x12345678);
});

test('retains weight zero and learn as data while emitting clear diagnostics', () => {
  const bytes = new Uint8Array(16);
  new DataView(bytes.buffer).setUint32(12, 0xffffffff, false);
  const record = decodeRecord(bytes);
  assert.equal(record.weight, 0);
  assert.equal(record.learn, 0xffffffff);
  assert.deepEqual(record.issues.map(issue => issue.code), ['NULL_MOVE_SHOULD_BE_IGNORED', 'ZERO_WEIGHT_ENTRY']);
});

test('separately detects reserved bit and invalid promotion code', () => {
  const move = decodeRawMove(0xf000);
  assert.equal(move.reservedBit15, true);
  assert.equal(move.promotionCode, 7);
});

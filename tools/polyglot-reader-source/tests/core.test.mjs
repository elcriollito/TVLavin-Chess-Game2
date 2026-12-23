import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodeRecord, polyglotKeyFromFen } from '../src/core/index.js';

test('Stage 2 retains exact big-endian decoding', () => {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, 0x463b96181691fc9cn, false);
  view.setUint16(8, 796, false); view.setUint16(10, 100, false); view.setUint32(12, 0xffffffff, false);
  const record = decodeRecord(bytes);
  assert.equal(record.keyHex, '463b96181691fc9c'); assert.equal(record.rawMove, 796); assert.equal(record.weight, 100); assert.equal(record.learn, 0xffffffff);
});

test('Stage 2 FEN hash still matches all python-chess goldens', async () => {
  const goldens = JSON.parse(await readFile(new URL('./goldens/python-chess-fen-keys.json', import.meta.url), 'utf8'));
  for (const item of goldens.positions) assert.equal(polyglotKeyFromFen(item.fen).toString(16).padStart(16, '0'), item.key_hex);
});

test('browser adapter imports no Creator implementation', async () => {
  const files = ['../src/core/fen-zobrist.js','../src/core/record-codec.js','../src/polyglot-worker.js'];
  const text = (await Promise.all(files.map(path => readFile(new URL(path, import.meta.url), 'utf8')))).join('\n');
  assert.doesNotMatch(text, /polyglot-core\.js|TVLavin-Chess-Game2/i);
});

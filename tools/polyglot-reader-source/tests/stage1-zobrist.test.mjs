import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { polyglotKeyHexFromFen, randomTableProvenance } from '../src/core/index.js';

const goldens = JSON.parse(await readFile(new URL('./goldens/python-chess-fen-keys.json', import.meta.url), 'utf8'));

test('canonical random table provenance is fixed', () => {
  assert.equal(randomTableProvenance.entries, 781);
  assert.equal(randomTableProvenance.packedBigEndianSha256, '9aee840377ba74c9a7fe8e254958ad312aa15766257d18823f866b070cbcc9e8');
});

test('independent FEN hasher matches 200 deterministic python-chess positions', () => {
  for (const row of goldens.positions) assert.equal(polyglotKeyHexFromFen(row.fen), row.key_hex, `position ${row.index}: ${row.fen}`);
});

test('matches the canonical starting key', () => {
  assert.equal(polyglotKeyHexFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), '463b96181691fc9c');
});

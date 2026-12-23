import { Chess } from 'chess.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { polyglotKeyFromFen } from '../src/core/fen-zobrist.js';

const square = value => (Number(value[1]) - 1) * 8 + value.charCodeAt(0) - 97;
const promotionCode = Object.freeze({ n: 1, b: 2, r: 3, q: 4 });
const encodeMove = uci => square(uci.slice(2, 4)) | (square(uci.slice(0, 2)) << 6) | ((promotionCode[uci[4]] ?? 0) << 12);

function recordsForLine(moves, weights = {}) {
  const chess = new Chess();
  const rows = [];
  for (const uci of moves) {
    const key = polyglotKeyFromFen(chess.fen());
    rows.push({ key, rawMove: encodeMove(uci), weight: weights[`${key.toString(16)}:${uci}`] ?? 100, learn: 0 });
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }
  return rows;
}

function encode(rows) {
  const unique = new Map();
  for (const row of rows) unique.set(`${row.key}:${row.rawMove}`, row);
  const sorted = [...unique.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : a.rawMove - b.rawMove);
  const bytes = new Uint8Array(sorted.length * 16);
  const view = new DataView(bytes.buffer);
  sorted.forEach((row, index) => {
    const offset = index * 16;
    view.setBigUint64(offset, row.key, false);
    view.setUint16(offset + 8, row.rawMove, false);
    view.setUint16(offset + 10, row.weight, false);
    view.setUint32(offset + 12, row.learn, false);
  });
  return bytes;
}

const start = new Chess();
const startKey = polyglotKeyFromFen(start.fen()).toString(16);
const variation = [
  ...recordsForLine(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']),
  ...recordsForLine(['d2d4', 'd7d5', 'c2c4']),
  { key: polyglotKeyFromFen(start.fen()), rawMove: encodeMove('c2c4'), weight: 25, learn: 0 },
];
for (const row of variation) {
  const key = row.key.toString(16);
  if (key === startKey && row.rawMove === encodeMove('e2e4')) row.weight = 100;
  if (key === startKey && row.rawMove === encodeMove('d2d4')) row.weight = 100;
}

const cycle = recordsForLine(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3']);
const output = resolve('tests/fixtures');
await mkdir(output, { recursive: true });
await writeFile(resolve(output, 'navigation-variations.bin'), encode(variation));
await writeFile(resolve(output, 'navigation-cycle.bin'), encode(cycle));
console.log(JSON.stringify({ variationRecords: encode(variation).byteLength / 16, cycleRecords: encode(cycle).byteLength / 16 }));

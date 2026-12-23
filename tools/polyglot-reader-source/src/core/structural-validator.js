import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { RECORD_BYTES } from './record-codec.js';

const FAIL_CODES = new Set(['FILE_SIZE_NOT_MULTIPLE_OF_16', 'KEY_ORDER_DESCENT', 'MOVE_RESERVED_BIT_15_SET', 'INVALID_PROMOTION_CODE']);

function statusFromCounts(counts) {
  if ([...FAIL_CODES].some(code => counts[code])) return 'fail';
  return Object.values(counts).some(Boolean) ? 'warning' : 'pass';
}

export async function validateStructure(blob, options = {}) {
  if (!blob || typeof blob.slice !== 'function') throw new TypeError('A File/Blob-like object is required');
  const requested = options.chunkBytes ?? 8 * 1024 * 1024;
  const chunkBytes = Math.max(RECORD_BYTES, Math.floor(requested));
  const maxIssues = Math.max(1, options.maxIssues ?? 2_000);
  const hasher = options.sha256 === true ? sha256.create() : null;
  const counts = Object.create(null);
  const issues = [];
  const metrics = { bytesRead: 0, readOperations: 0, maxSliceBytes: 0, peakParseBufferBytes: 0 };
  const addIssue = (code, severity, detail = {}) => {
    counts[code] = (counts[code] ?? 0) + 1;
    if (issues.length < maxIssues) issues.push(Object.freeze({ code, severity, ...detail }));
  };

  const trailingBytes = blob.size % RECORD_BYTES;
  if (trailingBytes) addIssue('FILE_SIZE_NOT_MULTIPLE_OF_16', 'fail', { trailingBytes });

  let carry = new Uint8Array(0);
  let recordIndex = 0;
  let previousKey = null;
  let currentKey = null;
  const states = new Uint8Array(65_536);
  const weights = new Uint16Array(65_536);
  const learns = new Uint32Array(65_536);
  const touchedMoves = [];
  let zeroWeightEntries = 0;
  let nonZeroLearnEntries = 0;

  const resetGroup = () => {
    for (const move of touchedMoves) states[move] = 0;
    touchedMoves.length = 0;
  };

  for (let start = 0; start < blob.size; start += chunkBytes) {
    if (options.isCancelled?.()) {
      const error = new Error('Validation cancelled.');
      error.code = 'ABORTED';
      throw error;
    }
    const end = Math.min(blob.size, start + chunkBytes);
    const chunk = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    metrics.bytesRead += chunk.byteLength;
    metrics.readOperations += 1;
    metrics.maxSliceBytes = Math.max(metrics.maxSliceBytes, chunk.byteLength);
    if (hasher) hasher.update(chunk);
    let combined;
    if (carry.byteLength === 0) combined = chunk;
    else {
      combined = new Uint8Array(carry.byteLength + chunk.byteLength);
      combined.set(carry, 0);
      combined.set(chunk, carry.byteLength);
    }
    metrics.peakParseBufferBytes = Math.max(metrics.peakParseBufferBytes, combined.byteLength);
    const completeBytes = Math.floor(combined.byteLength / RECORD_BYTES) * RECORD_BYTES;
    const view = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
    for (let offset = 0; offset < completeBytes; offset += RECORD_BYTES) {
      const key = view.getBigUint64(offset, false);
      const rawMove = view.getUint16(offset + 8, false);
      const weight = view.getUint16(offset + 10, false);
      const learn = view.getUint32(offset + 12, false);
      if (previousKey !== null && key < previousKey) addIssue('KEY_ORDER_DESCENT', 'fail', { recordIndex, previousKeyHex: previousKey.toString(16).padStart(16, '0'), keyHex: key.toString(16).padStart(16, '0') });
      previousKey = key;

      if (currentKey === null || key !== currentKey) {
        resetGroup();
        currentKey = key;
      }
      const state = states[rawMove];
      if (state === 0) {
        states[rawMove] = 1;
        weights[rawMove] = weight;
        learns[rawMove] = learn;
        touchedMoves.push(rawMove);
      } else if (weights[rawMove] === weight && learns[rawMove] === learn) {
        addIssue('DUPLICATE_EXACT', 'warning', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove });
      } else {
        addIssue('DUPLICATE_KEY_MOVE_CONFLICT', 'warning', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove });
      }

      if (rawMove & 0x8000) addIssue('MOVE_RESERVED_BIT_15_SET', 'fail', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove });
      const promotionCode = (rawMove >> 12) & 0x7;
      if (promotionCode > 4) addIssue('INVALID_PROMOTION_CODE', 'fail', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove, promotionCode });
      if (rawMove === 0) addIssue('NULL_MOVE_SHOULD_BE_IGNORED', 'warning', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove });
      if (weight === 0) addIssue('ZERO_WEIGHT_ENTRY', 'warning', { recordIndex, keyHex: key.toString(16).padStart(16, '0'), rawMove });
      if (weight === 0) zeroWeightEntries += 1;
      if (learn !== 0) nonZeroLearnEntries += 1;
      recordIndex += 1;
    }
    carry = completeBytes === combined.byteLength ? new Uint8Array(0) : combined.slice(completeBytes);
    options.onProgress?.(Object.freeze({ bytesRead: metrics.bytesRead, fileBytes: blob.size, recordsRead: recordIndex }));
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  resetGroup();

  const ordering = counts.KEY_ORDER_DESCENT ? 'unsorted' : 'sorted';
  return Object.freeze({
    schema: 'caissa-polyglot-structure/v1',
    status: statusFromCounts(counts),
    fileBytes: blob.size,
    recordCount: Math.floor(blob.size / RECORD_BYTES),
    trailingBytes,
    ordering,
    zeroWeightEntries,
    nonZeroLearnEntries,
    issueCounts: Object.freeze({ ...counts }),
    issues: Object.freeze(issues),
    issuesTruncated: issues.length < Object.values(counts).reduce((sum, value) => sum + value, 0),
    sha256: hasher ? bytesToHex(hasher.digest()) : null,
    metrics: Object.freeze(metrics),
  });
}

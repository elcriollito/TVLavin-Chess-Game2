export const RECORD_BYTES = 16;

const FILES = 'abcdefgh';
const PROMOTIONS = Object.freeze([null, 'n', 'b', 'r', 'q']);

export function squareName(square) {
  if (!Number.isInteger(square) || square < 0 || square > 63) throw new RangeError('square must be 0..63');
  return `${FILES[square & 7]}${(square >> 3) + 1}`;
}

export function decodeRawMove(rawMove) {
  if (!Number.isInteger(rawMove) || rawMove < 0 || rawMove > 0xffff) throw new RangeError('rawMove must be uint16');
  const to = rawMove & 0x3f;
  const from = (rawMove >> 6) & 0x3f;
  const promotionCode = (rawMove >> 12) & 0x7;
  const promotion = PROMOTIONS[promotionCode] ?? null;
  return Object.freeze({
    rawMove,
    from,
    to,
    fromSquare: squareName(from),
    toSquare: squareName(to),
    promotionCode,
    promotion,
    rawUci: `${squareName(from)}${squareName(to)}${promotion ?? ''}`,
    reservedBit15: (rawMove & 0x8000) !== 0,
  });
}

export function decodeRecord(source, offset = 0, recordIndex = null) {
  let view;
  if (source instanceof DataView) view = source;
  else if (source instanceof ArrayBuffer) view = new DataView(source);
  else if (ArrayBuffer.isView(source)) view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  else throw new TypeError('source must be a DataView, ArrayBuffer, or typed array');
  if (offset < 0 || offset + RECORD_BYTES > view.byteLength) throw new RangeError('record requires 16 bytes');

  const key = view.getBigUint64(offset, false);
  const rawMove = view.getUint16(offset + 8, false);
  const weight = view.getUint16(offset + 10, false);
  const learn = view.getUint32(offset + 12, false);
  const move = decodeRawMove(rawMove);
  const issues = [];
  if (move.reservedBit15) issues.push({ code: 'MOVE_RESERVED_BIT_15_SET', severity: 'fail' });
  if (move.promotionCode > 4) issues.push({ code: 'INVALID_PROMOTION_CODE', severity: 'fail', promotionCode: move.promotionCode });
  if (rawMove === 0) issues.push({ code: 'NULL_MOVE_SHOULD_BE_IGNORED', severity: 'warning' });
  if (weight === 0) issues.push({ code: 'ZERO_WEIGHT_ENTRY', severity: 'warning' });

  return Object.freeze({
    recordIndex,
    key,
    keyHex: key.toString(16).padStart(16, '0'),
    rawMove,
    weight,
    learn,
    move,
    issues: Object.freeze(issues),
  });
}

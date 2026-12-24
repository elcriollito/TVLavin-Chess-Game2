import { POLYGLOT_RANDOM, POLYGLOT_RANDOM_SHA256 } from './polyglot-random.js';

const PIECE_TYPE = Object.freeze({ p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 });

export function parseFenForPolyglot(fen) {
  if (typeof fen !== 'string') throw new TypeError('FEN must be a string');
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4) throw new Error('FEN requires placement, turn, castling and en-passant fields');
  const [placement, turn, castling, ep] = fields;
  if (!['w', 'b'].includes(turn)) throw new Error('Invalid FEN active color');
  if (!/^(?:-|[KQkq]+)$/.test(castling)) throw new Error('Invalid FEN castling field');
  if (!(ep === '-' || /^[a-h][36]$/.test(ep))) throw new Error('Invalid FEN en-passant field');

  const ranks = placement.split('/');
  if (ranks.length !== 8) throw new Error('FEN placement must contain eight ranks');
  const pieces = [];
  const bySquare = new Map();
  for (let rankIndex = 0; rankIndex < 8; rankIndex += 1) {
    let file = 0;
    for (const token of ranks[rankIndex]) {
      if (/^[1-8]$/.test(token)) file += Number(token);
      else {
        const lower = token.toLowerCase();
        if (!(lower in PIECE_TYPE) || file >= 8) throw new Error('Invalid FEN piece placement');
        const square = (7 - rankIndex) * 8 + file;
        const color = token === token.toUpperCase() ? 'w' : 'b';
        const piece = Object.freeze({ color, type: lower, square });
        pieces.push(piece);
        bySquare.set(square, piece);
        file += 1;
      }
    }
    if (file !== 8) throw new Error('Each FEN rank must contain eight squares');
  }
  return Object.freeze({ pieces: Object.freeze(pieces), bySquare, turn, castling, ep });
}

function epSquareIndex(ep) {
  return (Number(ep[1]) - 1) * 8 + (ep.charCodeAt(0) - 97);
}

export function polyglotKeyFromFen(fen) {
  const parsed = parseFenForPolyglot(fen);
  let key = 0n;
  for (const piece of parsed.pieces) {
    const pivot = piece.color === 'w' ? 1 : 0;
    const pieceIndex = PIECE_TYPE[piece.type] * 2 + pivot;
    key ^= POLYGLOT_RANDOM[64 * pieceIndex + piece.square];
  }
  if (parsed.castling.includes('K')) key ^= POLYGLOT_RANDOM[768];
  if (parsed.castling.includes('Q')) key ^= POLYGLOT_RANDOM[769];
  if (parsed.castling.includes('k')) key ^= POLYGLOT_RANDOM[770];
  if (parsed.castling.includes('q')) key ^= POLYGLOT_RANDOM[771];

  if (parsed.ep !== '-') {
    const epSquare = epSquareIndex(parsed.ep);
    const sources = parsed.turn === 'w'
      ? [epSquare - 9, epSquare - 7]
      : [epSquare + 7, epSquare + 9];
    const capturerExists = sources.some(square => {
      if (square < 0 || square > 63 || Math.abs((square & 7) - (epSquare & 7)) !== 1) return false;
      const piece = parsed.bySquare.get(square);
      return piece?.type === 'p' && piece.color === parsed.turn;
    });
    if (capturerExists) key ^= POLYGLOT_RANDOM[772 + (epSquare & 7)];
  }
  if (parsed.turn === 'w') key ^= POLYGLOT_RANDOM[780];
  return key;
}

export function polyglotKeyHexFromFen(fen) {
  return polyglotKeyFromFen(fen).toString(16).padStart(16, '0');
}

export const randomTableProvenance = Object.freeze({
  entries: POLYGLOT_RANDOM.length,
  packedBigEndianSha256: POLYGLOT_RANDOM_SHA256,
  source: 'python-chess POLYGLOT_RANDOM_ARRAY',
});

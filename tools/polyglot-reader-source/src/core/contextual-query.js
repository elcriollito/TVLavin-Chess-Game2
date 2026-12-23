import { Chess } from 'chess.js';
import { polyglotKeyFromFen } from './fen-zobrist.js';

const PROMOTION_CODE = Object.freeze({ n: 1, b: 2, r: 3, q: 4 });
const SQUARE_INDEX = square => (Number(square[1]) - 1) * 8 + square.charCodeAt(0) - 97;

function encodeLegalCandidate(move) {
  let target = move.to;
  const flags = String(move.flags ?? '');
  const isKingsideCastle = flags.includes('k');
  const isQueensideCastle = flags.includes('q');
  if (isKingsideCastle) target = move.color === 'w' ? 'h1' : 'h8';
  else if (isQueensideCastle) target = move.color === 'w' ? 'a1' : 'a8';
  const promotion = move.promotion ? PROMOTION_CODE[move.promotion] : 0;
  return SQUARE_INDEX(target) | (SQUARE_INDEX(move.from) << 6) | (promotion << 12);
}

function contextualize(record, legalByRaw) {
  const candidates = legalByRaw.get(record.rawMove) ?? [];
  const candidate = candidates[0] ?? null;
  return Object.freeze({
    ...record,
    contextual: Object.freeze({
      status: candidate ? 'legal' : 'illegal',
      uci: candidate ? `${candidate.from}${candidate.to}${candidate.promotion ?? ''}` : null,
      san: candidate?.san ?? null,
      isCastling: candidate ? String(candidate.flags).includes('k') || String(candidate.flags).includes('q') : false,
      isEnPassant: candidate ? String(candidate.flags).includes('e') : false,
      ambiguousCandidates: Math.max(0, candidates.length - 1),
    }),
  });
}

export async function queryFen(book, fen, options = {}) {
  let chess;
  try { chess = new Chess(fen); }
  catch (error) {
    const wrapped = new Error(`Invalid FEN: ${error.message}`);
    wrapped.code = 'INVALID_FEN';
    throw wrapped;
  }
  const key = polyglotKeyFromFen(fen);
  const raw = await book.queryKey(key, options);
  const legalByRaw = new Map();
  for (const move of chess.moves({ verbose: true })) {
    const encoded = encodeLegalCandidate(move);
    const list = legalByRaw.get(encoded) ?? [];
    list.push(move);
    legalByRaw.set(encoded, list);
  }
  const totalWeight = raw.entries.reduce((sum, entry) => sum + entry.weight, 0);
  const entries = raw.entries.map(entry => {
    const contextual = contextualize(entry, legalByRaw);
    return Object.freeze({
      ...contextual,
      bookShare: totalWeight > 0 ? entry.weight / totalWeight : null,
    });
  });
  const illegalEntries = entries.filter(entry => entry.contextual.status !== 'legal').length;
  return Object.freeze({
    schema: 'caissa-polyglot-position/v1',
    fen: chess.fen(),
    requestedFen: fen,
    key,
    keyHex: key.toString(16).padStart(16, '0'),
    status: illegalEntries ? 'warning' : 'pass',
    structuralStatus: null,
    illegalEntries,
    totalWeight,
    firstIndex: raw.firstIndex,
    afterIndex: raw.afterIndex,
    entries: Object.freeze(entries),
  });
}

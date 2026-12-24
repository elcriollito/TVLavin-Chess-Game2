import { Chess } from 'chess.js';
import { polyglotKeyFromFen } from './fen-zobrist.js';
import { queryFen } from './contextual-query.js';

const clampInteger = (value, fallback, minimum, maximum) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback;
};

const keyHex = fen => polyglotKeyFromFen(fen).toString(16).padStart(16, '0');

function deterministicEntries(entries) {
  return entries
    .filter(entry => entry.contextual.status === 'legal')
    .toSorted((left, right) => (
      right.weight - left.weight
      || left.rawMove - right.rawMove
      || left.contextual.uci.localeCompare(right.contextual.uci)
      || (left.index ?? 0) - (right.index ?? 0)
    ));
}

function stableLineId(moves) {
  let hash = 0x811c9dc5;
  for (const code of moves.map(move => move.uci).join(' ').split('')) {
    hash ^= code.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `book-line-${hash.toString(16).padStart(8, '0')}`;
}

function frozenLine(moves, terminal, transpositions) {
  return Object.freeze({
    id: stableLineId(moves),
    san: moves.map(move => move.san).join(' '),
    uci: moves.map(move => move.uci).join(' '),
    plyCount: moves.length,
    terminal,
    transpositions,
    moves: Object.freeze(moves.map(move => Object.freeze({ ...move }))),
  });
}

export async function enumerateBookLines(book, rootFen, options = {}) {
  let root;
  try { root = new Chess(rootFen); }
  catch (error) {
    const wrapped = new Error(`Invalid FEN: ${error.message}`);
    wrapped.code = 'INVALID_FEN';
    throw wrapped;
  }

  const offset = clampInteger(options.offset, 0, 0, 10_000);
  const limit = clampInteger(options.limit, 10, 1, 50);
  const maxDepth = clampInteger(options.maxDepth, 128, 1, 512);
  const maxNodes = clampInteger(options.maxNodes, 20_000, 64, 100_000);
  const target = offset + limit + 1;
  const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const queryCache = new Map();
  const positionVisits = new Map();
  const lineSequences = new Set();
  const discovered = [];
  let nodesVisited = 0;
  let cancelled = false;
  let nodeLimitReached = false;
  let pageBoundaryReached = false;

  const addLine = (moves, terminal, transpositions) => {
    if (!moves.length) return;
    const sequence = moves.map(move => move.uci).join(' ');
    if (lineSequences.has(sequence)) return;
    lineSequences.add(sequence);
    discovered.push(frozenLine(moves, terminal, transpositions));
    if (discovered.length >= target) pageBoundaryReached = true;
  };

  const query = async fen => {
    const key = keyHex(fen);
    if (!queryCache.has(key)) queryCache.set(key, queryFen(book, fen));
    return queryCache.get(key);
  };

  const visit = async (fen, moves, pathKeys, transpositions) => {
    if (pageBoundaryReached || nodeLimitReached || cancelled) return;
    if (isCancelled()) { cancelled = true; return; }
    if (nodesVisited >= maxNodes) { nodeLimitReached = true; return; }
    nodesVisited += 1;
    if (nodesVisited % 32 === 0) {
      onProgress({ nodesVisited, linesDiscovered: discovered.length });
      await new Promise(resolve => setTimeout(resolve, 0));
      if (isCancelled()) { cancelled = true; return; }
    }
    if (moves.length >= maxDepth) {
      addLine(moves, 'depth-limit', transpositions);
      return;
    }

    const position = await query(fen);
    const entries = deterministicEntries(position.entries);
    if (!entries.length) {
      addLine(moves, 'book-end', transpositions);
      return;
    }

    for (const entry of entries) {
      if (pageBoundaryReached || nodeLimitReached || cancelled) break;
      const next = new Chess(fen);
      const move = next.move(entry.contextual.uci);
      if (!move) continue;
      const afterFen = next.fen();
      const afterKey = keyHex(afterFen);
      const moveRecord = {
        beforeFen: fen,
        afterFen,
        keyHex: position.keyHex,
        uci: entry.contextual.uci,
        san: move.san,
        weight: entry.weight,
        choiceMode: entry === entries[0] ? 'highest-weight' : 'alternative',
      };
      if (pathKeys.has(afterKey)) {
        addLine([...moves, moveRecord], 'cycle', transpositions);
        continue;
      }
      const priorVisits = positionVisits.get(afterKey) ?? 0;
      positionVisits.set(afterKey, priorVisits + 1);
      await visit(
        afterFen,
        [...moves, moveRecord],
        new Set([...pathKeys, afterKey]),
        transpositions + (priorVisits > 0 ? 1 : 0),
      );
    }
  };

  const normalizedRootFen = root.fen();
  const rootKey = keyHex(normalizedRootFen);
  positionVisits.set(rootKey, 1);
  await visit(normalizedRootFen, [], new Set([rootKey]), 0);
  onProgress({ nodesVisited, linesDiscovered: discovered.length });

  if (cancelled) {
    const error = new Error('Book line enumeration was cancelled.');
    error.code = 'CANCELLED';
    throw error;
  }

  const page = discovered.slice(offset, offset + limit).map((line, index) => Object.freeze({
    ...line,
    rank: offset + index + 1,
  }));
  const hasMore = discovered.length > offset + limit;
  return Object.freeze({
    schema: 'caissa-polyglot-book-lines/v1',
    rootFen: normalizedRootFen,
    offset,
    limit,
    maxDepth,
    maxNodes,
    nodesVisited,
    cachedPositions: queryCache.size,
    lines: Object.freeze(page),
    hasMore,
    truncated: nodeLimitReached,
    nodeLimitReached,
    note: 'Book Lines are reconstructed variants from BIN positions and moves; they are not original PGN games.',
  });
}

import { BlobBook, createValidationReport, enumerateBookLines, queryFen, validateStructure } from './core/index.js';

let file = null;
let book = null;
let structure = null;
let generation = 0;
let cancelled = false;
let lineEnumerationGeneration = 0;

const safe = value => JSON.parse(JSON.stringify(value, (_, item) => typeof item === 'bigint' ? item.toString(16).padStart(16, '0') : item));
const reply = (id, ok, payload, error) => postMessage(ok ? { id, ok, payload: safe(payload) } : { id, ok, error: { code: error?.code || 'UNKNOWN', message: error?.message || String(error) } });

self.onmessage = async event => {
  const { id, type, payload = {}, generation: requestGeneration } = event.data;
  if (type === 'cancel') { cancelled = true; lineEnumerationGeneration += 1; return; }
  if (type === 'cancel-line-enumeration') { lineEnumerationGeneration += 1; return; }
  if (type === 'reset') { file = null; book = null; structure = null; cancelled = true; lineEnumerationGeneration += 1; generation = requestGeneration; return reply(id, true, { reset: true }); }
  try {
    if (type === 'open') {
      cancelled = true;
      lineEnumerationGeneration += 1;
      generation = requestGeneration;
      file = payload.file;
      book = new BlobBook(file, { pageBytes: 64 * 1024, maxPages: 64 });
      structure = null;
      cancelled = false;
      return reply(id, true, { name: file.name, size: file.size, ordering: 'unknown' });
    }
    if (!file || !book) throw Object.assign(new Error('No book is open.'), { code: 'NO_BOOK' });
    if (requestGeneration !== generation) throw Object.assign(new Error('Stale request.'), { code: 'STALE_REQUEST' });
    if (type === 'validate') {
      cancelled = false;
      const started = performance.now();
      structure = await validateStructure(file, {
        chunkBytes: payload.chunkBytes ?? 8 * 1024 * 1024,
        sha256: payload.sha256 === true,
        isCancelled: () => cancelled || requestGeneration !== generation,
        onProgress: progress => postMessage({ type: 'progress', payload: { ...progress, generation } }),
      });
      book.setOrdering(structure.ordering);
      return reply(id, true, { structure, elapsedMs: performance.now() - started });
    }
    if (type === 'query') {
      if (structure?.ordering === 'unsorted') throw Object.assign(new Error('Binary search is disabled for this unsorted book.'), { code: 'UNSORTED_BOOK' });
      const started = performance.now();
      const result = await queryFen(book, payload.fen);
      return reply(id, true, { result, elapsedMs: performance.now() - started, metrics: book.metrics(), ordering: structure?.ordering ?? 'unknown' });
    }
    if (type === 'enumerate-lines') {
      if (structure?.ordering === 'unsorted') throw Object.assign(new Error('Book Lines require a sorted book.'), { code: 'UNSORTED_BOOK' });
      cancelled = false;
      const lineRequestGeneration = ++lineEnumerationGeneration;
      const started = performance.now();
      const result = await enumerateBookLines(book, payload.fen, {
        offset: payload.offset,
        limit: payload.limit,
        maxDepth: payload.maxDepth,
        maxNodes: payload.maxNodes,
        isCancelled: () => cancelled || requestGeneration !== generation || lineRequestGeneration !== lineEnumerationGeneration,
        onProgress: progress => {
          if (lineRequestGeneration === lineEnumerationGeneration) postMessage({ type: 'progress', payload: { phase: 'book-lines', ...progress, generation } });
        },
      });
      return reply(id, true, { result, elapsedMs: performance.now() - started, metrics: book.metrics() });
    }
    if (type === 'report') return reply(id, true, createValidationReport({ fileName: file.name, structure, positions: payload.positions ?? [], toolVersion: '0.2.3' }));
    throw Object.assign(new Error(`Unsupported operation: ${type}`), { code: 'UNSUPPORTED_OPERATION' });
  } catch (error) { reply(id, false, null, error); }
};

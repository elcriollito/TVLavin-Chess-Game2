import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import smallchess from '../api/pgn/smallchess.js';
import { fetchLichessGames } from '../api/_lib/lichess-games.js';
import { validateLibraryPushBody } from '../api/library/push.js';
import {
  createInferenceAdmissionController,
  createScannerPublicRecognitionService
} from '../api/_lib/scanner-public-recognition-service.js';

function response() {
  return {
    statusCode: null, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; }
  };
}

test('legacy FICS bridge cannot log command or TCP payload contents', async () => {
  const source = await readFile(new URL('../gateway/fics-local-node/fics-gateway.cjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Browser command:\s*\$\{JSON\.stringify\(command\)\}/u);
  assert.doesNotMatch(source, /JSON\.stringify\(text\)/u);
  assert.match(source, /Forwarding browser command \(\$\{Buffer\.byteLength\(command, 'utf8'\)\} bytes\)/u);
});

test('retired SmallChess route never contacts its upstream', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('upstream must not be called'); };
  try {
    const res = response();
    await smallchess({ method: 'GET', query: { file: 'Bobby Fischer.pgn' } }, res);
    assert.equal(res.statusCode, 410);
    assert.equal(res.body.error, 'Legacy PGN proxy retired');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scanner timeout retains its admission slot until native work settles', async () => {
  let finish;
  const blocked = new Promise(resolve => { finish = resolve; });
  const admission = createInferenceAdmissionController(1);
  const service = createScannerPublicRecognitionService({
    env: { CAISSA_SCANNER_PUBLIC_STAGE: 'public-beta' },
    authenticate: async () => ({ authenticated: false }),
    rateLimit: () => ({ allowed: true, remaining: 3 }),
    infer: async () => blocked,
    admission,
    timeoutMs: 5,
    log: () => {}
  });
  const req = { method: 'POST', headers: { host: 'caissa.test', origin: 'https://caissa.test', 'content-type': 'application/json' }, body: {} };
  const first = response();
  await service.recognize(req, first);
  assert.equal(first.statusCode, 504);
  assert.equal(admission.snapshot().active, 1);
  const second = response();
  await service.recognize(req, second);
  assert.equal(second.statusCode, 503);
  finish({ metrics: {}, response: {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(admission.snapshot().active, 0);
});

test('library sync rejects aggregate, item, type, and count amplification', () => {
  assert.equal(validateLibraryPushBody({ positions: 'not-an-array' }).ok, false);
  assert.equal(validateLibraryPushBody({ positions: Array.from({ length: 201 }, () => ({})) }).ok, false);
  assert.equal(validateLibraryPushBody({ positions: [{ annotations: ['x'.repeat(70 * 1024)] }] }).ok, false);
  assert.equal(validateLibraryPushBody({ positions: [], collections: [], deletions: [] }).ok, true);
});

test('Lichess relay rejects declared and actual oversized responses', async () => {
  for (const declared of [undefined, '100', String(6 * 1024 * 1024)]) {
    const headers = new Headers({ 'content-type': 'application/x-ndjson' });
    if (declared) headers.set('content-length', declared);
    let cancelled = false;
    let signal;
    const body = new ReadableStream({
      start(stream) { stream.enqueue(new Uint8Array(5 * 1024 * 1024 + 1)); },
      cancel() { cancelled = true; }
    });
    const result = await fetchLichessGames({ username: 'caissa_test', max: 10 }, {
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        return new Response(body, { headers });
      }
    });
    assert.equal(result.status, 502);
    assert.match(result.body.error, /safety limit/u);
    assert.equal(signal.aborted, true);
    if (!declared || declared === '100') assert.equal(cancelled, true);
  }
});

test('Lichess relay cancels a stalled body on deadline or caller disconnect', async () => {
  for (const disconnect of [false, true]) {
    const client = new AbortController();
    let cancelled = false;
    const result = await fetchLichessGames({ username: 'caissa_test' }, {
      signal: client.signal,
      timeoutMs: disconnect ? 1000 : 15,
      fetchImpl: async () => new Response(new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('{"pgn":'));
          if (disconnect) setImmediate(() => client.abort());
        },
        cancel() { cancelled = true; }
      }), { headers: { 'content-type': 'application/x-ndjson' } })
    });
    assert.equal(result.status, disconnect ? 499 : 504);
    assert.equal(cancelled, true);
  }
});

test('Lichess relay rejects an interrupted NDJSON body', async () => {
  const result = await fetchLichessGames({ username: 'caissa_test' }, {
    fetchImpl: async () => new Response(new ReadableStream({
      pull(stream) { stream.error(new Error('connection interrupted')); }
    }), { headers: { 'content-type': 'application/x-ndjson' } })
  });
  assert.equal(result.status, 502);
  assert.equal(result.body.success, false);
});

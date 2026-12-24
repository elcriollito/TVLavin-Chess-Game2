import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import smallchess from '../api/pgn/smallchess.js';
import { createRecognitionHandler } from '../api/scanner/public/recognize.js';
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

test('separate calls to the public handler share capacity across a timeout', async () => {
  let finish;
  let calls = 0;
  const blocked = new Promise(resolve => { finish = resolve; });
  const handler = createRecognitionHandler({
    env: { CAISSA_SCANNER_PUBLIC_STAGE: 'public-beta' },
    authenticate: async () => ({ authenticated: false }),
    rateLimit: () => ({ allowed: true, remaining: 3 }),
    infer: async () => { calls++; return blocked; },
    timeoutMs: 15,
    log: () => {}
  });
  const request = () => handler({
    method: 'POST', body: {}, headers: { host: 'caissa.test', origin: 'https://caissa.test', 'content-type': 'application/json' }
  }, response());
  const first = request();
  const busy = await request();
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.body.error, 'INFERENCE_OVERLOADED');
  assert.equal((await first).statusCode, 504);
  assert.equal((await request()).statusCode, 503);
  assert.equal(calls, 1);
  finish({ metrics: {}, response: {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await request()).statusCode, 200);
  assert.equal(calls, 2);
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
    assert.equal(cancelled, true);
  }
});

test('early HTTP and content-type rejection releases an unread relay stream', async () => {
  for (const status of [200, 404, 429, 503]) {
    let cancellations = 0;
    const stream = new ReadableStream({ cancel() { cancellations++; } });
    const result = await fetchLichessGames({ username: 'caissa_test' }, {
      fetchImpl: async () => new Response(stream, { status, headers: { 'content-type': 'text/html' } })
    });
    assert.equal(result.body.success, false);
    assert.equal(cancellations, 1);
  }
});

test('library limits use actual UTF-8 JSON bytes and reject malformed entries before access', () => {
  const atLimit = { text: 'é'.repeat(32762) + 'x' };
  assert.equal(Buffer.byteLength(JSON.stringify(atLimit)), 65536);
  for (const field of ['positions', 'collections', 'deletions']) {
    const check = items => validateLibraryPushBody({ [field]: items }).ok;
    assert.ok(check([atLimit]));
    assert.equal(check([{ text: atLimit.text + 'x' }]), false);
    assert.equal(check(Array(16).fill(atLimit)), false);
    assert.equal(check(Array(200).fill({})), true);
    assert.equal(check(Array(201).fill({})), false);
    for (const value of [null, 1, 'bad', []]) assert.equal(check([value]), false);
  }
  const budget = 1024 * 1024 - Buffer.byteLength(JSON.stringify({ padding: '' }));
  assert.ok(validateLibraryPushBody({ padding: 'x'.repeat(budget) }).ok);
  assert.equal(validateLibraryPushBody({ padding: 'x'.repeat(budget + 1) }).ok, false);
});

test('scanner admission stays bounded under bursts and duplicate releases', () => {
  for (const limit of [0, -1, 1.5, 9, Infinity]) {
    assert.equal(createInferenceAdmissionController(limit).snapshot().limit, 1);
  }
  const admission = createInferenceAdmissionController(3);
  const accepted = Array.from({ length: 32 }, () => admission.tryAcquire()).filter(Boolean);
  assert.equal(accepted.length, 3);
  accepted[0]();
  accepted[0]();
  assert.equal(admission.snapshot().active, 2);
  const last = admission.tryAcquire();
  assert.equal(admission.tryAcquire(), null);
  for (const release of [...accepted, last]) release();
  assert.equal(admission.snapshot().active, 0);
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

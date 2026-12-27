import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { FicsAdmission, claimConnection } from '../src/admission.js';

function fixtures() {
  const store = new Map();
  let queue = Promise.resolve();
  const state = { storage: { transaction(fn) {
    const result = queue.then(() => fn({ get: key => structuredClone(store.get(key)), put: (key, value) => store.set(key, value) }));
    queue = result.catch(() => {});
    return result;
  } } };
  const env = {
    FICS_ADMISSION_MODE: 'enforced', FICS_ADMISSION_KEY: randomBytes(32).toString('base64url'),
    FICS_MAX_GLOBAL: '3', FICS_MAX_PER_SOURCE: '2', MAX_SESSION_SECONDS: '120',
    FICS_COORDINATOR: {
      idFromName: name => name,
      get: () => ({ fetch: (url, options) => new FicsAdmission(state, env).fetch(new Request(url, options)) })
    }
  };
  const acquire = (ip, overrides = {}) => claimConnection(new Request('https://fixture.invalid/ws',
    { headers: ip ? { 'CF-Connecting-IP': ip } : {} }), { ...env, ...overrides });
  return { store, acquire };
}

test('synthetic peers share global and per-source leases without storing their addresses', async () => {
  const { acquire, store } = fixtures();
  const first = await Promise.all(Array.from({ length: 8 }, () => acquire('192.0.2.1')));
  assert.equal(first.filter(item => item.allowed).length, 2);
  assert.equal(first.filter(item => item.status === 429).length, 6);
  assert.equal((await acquire('192.0.2.2')).allowed, true);
  assert.equal((await acquire('192.0.2.3')).status, 429);
  const one = first.find(item => item.allowed);
  await Promise.all([one.release(), one.release()]);
  assert.equal(store.get('leases').length, 2);
  assert.equal((await acquire('192.0.2.3')).allowed, true);
  assert.equal(JSON.stringify(store.get('leases')).includes('192.0.2.'), false);
  for (const row of store.get('leases')) row.until = 1;
  assert.equal((await acquire('192.0.2.4')).allowed, true);
  assert.equal(store.get('leases').length, 1);
});

test('missing and broken connection controls fail closed when selected', async () => {
  const { acquire } = fixtures();
  assert.equal((await acquire(null)).status, 503);
  for (const override of [{ FICS_ADMISSION_KEY: '' }, { FICS_ADMISSION_MODE: 'invalid' },
    { FICS_COORDINATOR: undefined }, { FICS_COORDINATOR: { get: () => { throw new Error(); } } }]) {
    assert.equal((await acquire('192.0.2.1', override)).status, 503);
  }
  assert.equal((await claimConnection(new Request('https://fixture.invalid'), {})).allowed, true);
});

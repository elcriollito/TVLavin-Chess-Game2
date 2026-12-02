import assert from 'node:assert/strict';
import test from 'node:test';
import { createPkceMaterial, decryptLichessSecret, encryptLichessSecret, hashLichessState } from '../../api/_lib/lichess-crypto.js';

const env = { CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };

test('AES-GCM round trips only with the bound CAISSA identity', () => {
    const encrypted = encryptLichessSecret('secret-token', 'token:user_a:lichess_a', env);
    assert.equal(decryptLichessSecret(encrypted, 'token:user_a:lichess_a', env), 'secret-token');
    assert.throws(() => decryptLichessSecret(encrypted, 'token:user_b:lichess_a', env), /LICHESS_SECRET_DECRYPTION_FAILED/);
    assert.equal(JSON.stringify(encrypted).includes('secret-token'), false);
});

test('PKCE material is high entropy, S256-compatible, and state hashes are stable', () => {
    const first = createPkceMaterial(), second = createPkceMaterial();
    assert.match(first.state, /^[A-Za-z0-9_-]{40,128}$/);
    assert.match(first.verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.match(first.challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(first.state, second.state);
    assert.equal(hashLichessState(first.state), hashLichessState(first.state));
});

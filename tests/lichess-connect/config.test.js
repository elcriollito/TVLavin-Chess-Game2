import assert from 'node:assert/strict';
import test from 'node:test';
import { lichessConnectConfig, publicLichessCapabilities } from '../../api/_lib/lichess-connect-config.js';

test('feature flag defaults off and exposes only verified Board API capabilities', () => {
    assert.equal(lichessConnectConfig({}).enabled, false);
    const capabilities = publicLichessCapabilities({ CAISSA_LICHESS_CONNECT_ENABLED: '1' });
    assert.deepEqual(capabilities.matchmaking, ['rapid', 'classical', 'correspondence']);
    assert.deepEqual(capabilities.directChallenge, ['blitz', 'rapid', 'classical', 'correspondence']);
    assert.deepEqual(capabilities.variants, ['standard']);
});

test('preview redirect is derived only from a Vercel hostname', () => {
    const valid = lichessConnectConfig({ CAISSA_LICHESS_CONNECT_ENABLED: 'true', VERCEL_ENV: 'preview', VERCEL_URL: 'caissa-test.vercel.app' });
    assert.equal(valid.redirectUri, 'https://caissa-test.vercel.app/api/lichess/connect?action=callback');
    const invalid = lichessConnectConfig({ CAISSA_LICHESS_BASE_URL: 'javascript:alert(1)' });
    assert.equal(invalid.redirectUri, '');
});

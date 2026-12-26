import test from 'node:test';
import assert from 'node:assert/strict';
import { createScannerPublicService } from '../api/_lib/scanner-public-service.js';
import { createScannerPublicSupabaseStore } from '../api/_lib/scanner-public-store.js';
import { createScannerFeedbackReviewAuthorizer } from '../api/_lib/scanner-feedback-review-auth.js';
import { planScannerImageLifecycle, executeScannerImageLifecycle } from '../api/_lib/scanner-governance-lifecycle.js';
import { buildPublicFeedbackExport } from '../api/_lib/scanner-public-export.js';
import { imageGovernanceConfig, resultsEnabled } from '../api/_lib/scanner-public-policy.js';
import { publicErrorMessage } from '../scanner/public/scanner-public-client.js';

const rehearsal = {
  NODE_ENV: 'test', CAISSA_SCANNER_PUBLIC_STAGE: 'public-beta',
  CAISSA_SCANNER_GOVERNANCE_EXPORT: 'enabled',
  CAISSA_SCANNER_IMAGE_GRANT_TTL_SECONDS: '900',
  CAISSA_SCANNER_IMAGE_USER_MAX_ACTIVE_UPLOADS: '3',
  CAISSA_SCANNER_IMAGE_USER_MAX_BYTES: '24000000', CAISSA_SCANNER_IMAGE_PROJECT_MAX_BYTES: '240000000'
};
const flags = { CAISSA_SCANNER_RESULTS_ENABLED: 'enabled', CAISSA_SCANNER_PHOTOS_ENABLED: 'enabled',
  CAISSA_SCANNER_REVIEW_ENABLED: 'enabled' };

test('recognition is independent from results, photos and review, including inherited Production settings', async () => {
  for (const env of [rehearsal, { ...rehearsal, ...flags, VERCEL_ENV: 'production' },
    { ...rehearsal, ...flags, VERCEL_ENV: 'preview', VERCEL_TARGET_ENV: 'preview' },
    { ...rehearsal, ...flags, CAISSA_SCANNER_GOVERNANCE_EXPORT: undefined }]) {
    const service = createScannerPublicService({ env, authenticate: async () => ({ authenticated: true, userId: 'subject' }),
      userStore: { getUserByClerkId: async () => ({ id: 'owner' }) },
      rateLimit: () => ({ allowed: true, remaining: 2 }) });
    const res = { setHeader() {}, status(status) { this.code = status; return this; }, json(body) { this.body = body; } };
    await service.status({ method: 'GET' }, res);
    assert.equal(res.body.available, true);
    assert.equal(res.body.imageSharingAvailable, false);
    assert.equal(res.body.resultsSharingAvailable, false);
    const req = { headers: { host: 'caissa.test', origin: 'https://caissa.test' },
      get body() { assert.fail('body read before admission'); } };
    for (const route of ['feedback', 'scan', 'failure', 'imageConsent', 'authorizeImage']) {
      req.method = route === 'authorizeImage' ? 'PUT' : 'POST';
      await service[route](req, res);
      assert.equal(res.code, 503);
    }
    const authorize = createScannerFeedbackReviewAuthorizer({ env,
      authenticate: () => assert.fail('review must be off') });
    assert.equal((await authorize(req)).status, 403);
  }
  assert.equal(resultsEnabled({ ...rehearsal, CAISSA_SCANNER_PHOTOS_ENABLED: 'enabled' }), false);
  assert.equal(imageGovernanceConfig({ ...rehearsal, CAISSA_SCANNER_RESULTS_ENABLED: 'enabled' }), null);
  assert.equal(imageGovernanceConfig({ ...rehearsal, ...flags, CAISSA_SCANNER_IMAGE_GRANT_TTL_SECONDS: '59' }), null);
});

test('a 409 requires a verified private object of identical content and type', async () => {
  let previous;
  const store = createScannerPublicSupabaseStore({ storage: { from: () => ({
    upload: async (_key, _bytes, options) => {
      assert.equal(options.upsert, false);
      return { error: { statusCode: 409 } };
    },
    download: async () => ({ data: previous })
  }) } });
  const input = { bytes: Buffer.from([1, 2, 3]), contentType: 'image/png', objectKey: 'synthetic' };
  for (previous of [null, new Blob([[1]], { type: 'image/png' }),
    new Blob([Buffer.from([1, 2, 4])], { type: 'image/png' }), new Blob([input.bytes], { type: 'image/jpeg' })]) {
    await assert.rejects(store.putImage(input), /IMAGE_STORAGE_MISMATCH/);
  }
  previous = new Blob([input.bytes], { type: input.contentType });
  assert.equal(await store.putImage(input), 'supabase://scanner-public-feedback-images/synthetic');
});

test('withdrawal before or during signing suppresses disclosure and stale exports', async () => {
  for (const revokedAt of [1, 2]) {
    let reads = 0, signs = 0;
    const store = createScannerPublicSupabaseStore({
      from(name) {
        assert.equal(name, 'scanner_reviewable_feedback');
        return { select() { return this; }, eq() { return this; },
          maybeSingle() { return { data: ++reads < revokedAt ? { feedback_id: 'test' } : null }; } };
      },
      storage: { from: () => ({ createSignedUrl() { signs++; return { data: { signedUrl: 'never-return' } }; } }) }
    });
    const ref = 'supabase://scanner-public-feedback-images/private';
    await assert.rejects(store.signedImage(ref, 61, 'test'), /IMAGE_EXPIRY_INVALID/);
    await assert.rejects(store.signedImage(ref, 60, 'test'), /IMAGE_CONSENT_INACTIVE/);
    assert.equal(signs, revokedAt - 1);
    assert.doesNotMatch(JSON.stringify(buildPublicFeedbackExport([{ payload: 'secret', imageStorageReference: ref }])), /secret|private/);
  }
});

test('held, shared, referenced and uncertain objects never authorize destructive execution', async () => {
  const past = '2026-09-01T00:00:00Z';
  const plan = planScannerImageLifecycle({
    now: '2026-10-01T00:00:00Z', orphanGraceMs: 1000, unboundUploadGraceMs: 1000,
    objects: ['legal', 'ref', 'busy', 'untracked'].map(key => ({ key, createdAt: past })),
    legalHoldKeys: ['legal'], referencedKeys: ['ref'], activeKeys: ['busy'],
    grants: [{ objectKey: 'same', status: 'bound' }, { objectKey: 'same', status: 'uploaded', createdAt: past },
      { objectKey: 'uncertain', status: 'reserved', storageWriteStartedAt: past, expiresAt: past }]
  });
  assert.deepEqual(plan.candidates.map(c => c.objectKey), ['untracked']);
  assert.equal(plan.protectedKeyCount, 5);
  await assert.rejects(executeScannerImageLifecycle(plan, { executionFlag: 'SCANNER_LIFECYCLE_EXECUTION_APPROVED',
    adapter: { deleteObject() { assert.fail(); } } }), /LIFECYCLE_EXECUTION_DISABLED/);
  assert.match(publicErrorMessage({ code: 'IMAGE_UPLOAD_GRANT_INACTIVE' }), /withdrawn/);
  assert.match(publicErrorMessage({ code: 'IMAGE_UPLOAD_UNCONFIRMED' }), /may exist/);
});

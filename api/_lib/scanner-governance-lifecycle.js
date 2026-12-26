function positiveDuration(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name}_REQUIRED`);
  return value;
}

function timestamp(value, name) {
  const time = Date.parse(String(value || ''));
  if (!Number.isFinite(time)) throw new Error(`${name}_INVALID`);
  return time;
}

function boundedLimit(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 1000) throw new Error('LIFECYCLE_LIMIT_INVALID');
  return value;
}

export function planScannerImageLifecycle({
  now,
  orphanGraceMs,
  unboundUploadGraceMs,
  maxItems = 100,
  objects = [],
  grants = [],
  feedbackIds = [],
  referencedKeys = [],
  legalHoldKeys = [],
  activeKeys = []
}) {
  const nowMs = timestamp(now, 'LIFECYCLE_NOW');
  const orphanCutoff = nowMs - positiveDuration(orphanGraceMs, 'ORPHAN_GRACE_MS');
  const unboundCutoff = nowMs - positiveDuration(unboundUploadGraceMs, 'UNBOUND_UPLOAD_GRACE_MS');
  const limit = boundedLimit(maxItems);
  const trackedKeys = new Set(grants.map(item => String(item.objectKey || '')).filter(Boolean));
  const boundFeedback = new Set(feedbackIds.map(String));

  const protectedKeys = new Set([...referencedKeys, ...legalHoldKeys, ...activeKeys].map(String));
  const seen = new Set();
  for (const item of grants) {
    if (seen.has(item.objectKey) || item.storageWriteStartedAt || item.status === 'uploading'
      || item.status === 'bound' || item.legalHold) protectedKeys.add(String(item.objectKey));
    seen.add(item.objectKey);
  }
  const orphanObjects = objects
    .filter(item => item.key && !item.legalHold && !protectedKeys.has(String(item.key)) && !trackedKeys.has(String(item.key)) && timestamp(item.createdAt, 'OBJECT_CREATED_AT') <= orphanCutoff)
    .map(item => ({ action: 'inspect-untracked-object', objectKey: String(item.key), reason: 'no-governance-grant' }));

  const expiredReservations = grants
    .filter(item => item.status === 'reserved' && !protectedKeys.has(String(item.objectKey)) && timestamp(item.expiresAt, 'GRANT_EXPIRES_AT') <= nowMs)
    .map(item => ({ action: 'expire-reservation', uploadId: String(item.uploadId), reason: 'grant-expired' }));

  const expiredUploads = grants
    .filter(item => item.status === 'uploading' && timestamp(item.expiresAt, 'GRANT_EXPIRES_AT') <= nowMs)
    .map(item => ({
      action: 'hold-uncertain-write',
      uploadId: String(item.uploadId),
      objectKey: String(item.objectKey),
      reason: 'upload-completion-not-recorded'
    }));

  const strandedUploads = grants
    .filter(item => item.status === 'uploaded' && !protectedKeys.has(String(item.objectKey))
      && !boundFeedback.has(String(item.feedbackId))
      && timestamp(item.uploadedAt || item.createdAt, 'UPLOAD_CREATED_AT') <= unboundCutoff)
    .map(item => ({
      action: 'inspect-stranded-upload',
      uploadId: String(item.uploadId),
      objectKey: String(item.objectKey),
      reason: 'uploaded-image-not-bound-to-feedback'
    }));

  const candidates = [...expiredReservations, ...expiredUploads, ...orphanObjects, ...strandedUploads]
    .sort((a, b) => `${a.action}:${a.objectKey || a.uploadId}`.localeCompare(`${b.action}:${b.objectKey || b.uploadId}`))
    .slice(0, limit);
  return Object.freeze({
    mode: 'dry-run',
    protectedKeyCount: protectedKeys.size,
    evaluatedAt: new Date(nowMs).toISOString(),
    configuredCutoffs: { orphanGraceMs, unboundUploadGraceMs },
    boundedAt: limit,
    candidateCount: candidates.length,
    candidates: Object.freeze(candidates)
  });
}

export async function executeScannerImageLifecycle() {
  throw new Error('LIFECYCLE_EXECUTION_DISABLED');
}

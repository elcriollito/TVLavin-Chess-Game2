import { authenticateRequest } from './auth.js';
import { createBetaProgramStore } from './beta-program-store.js';
import { checkRateLimit } from './rate-limit.js';
import { sha256, stableJson } from './scanner-beta-policy.js';
import {
  SCANNER_PUBLIC,
  imageGovernanceConfig,
  resultsEnabled,
  mutationRatePolicy,
  publicHeaders,
  publicScannerEnabled,
  sameOrigin
} from './scanner-public-policy.js';
import { createScannerPublicSupabaseStore } from './scanner-public-store.js';
import {
  MODEL,
  PLATFORMS,
  PUBLIC_FEEDBACK,
  createPublicFeedbackRecord,
  createPublicPredictionSnapshot,
  createPublicScanFailureRecord
} from '../../scanner/public/scanner-public-contract.js';
import { inferOrientation } from '../../scanner/orientation/scanner-orientation-inference.js';

const LOCALIZATION_VERSION = 'caissa-scanner-board-localizer/4';
const CAPTURE_TYPES = Object.freeze(['camera', 'gallery', 'screenshot', 'photo-of-screen']);

function reply(res, status, body) {
  publicHeaders(res);
  return res.status(status).json(body);
}

function jsonBody(req) {
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (Buffer.byteLength(raw) > SCANNER_PUBLIC.maxJsonBytes) throw new Error('PAYLOAD_TOO_LARGE');
  try { return typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); }
  catch (_) { throw new Error('INVALID_JSON'); }
}

function publicCode(error, fallback) {
  const code = String(error?.message || '');
  return /^[A-Z][A-Z0-9_]{1,86}$/.test(code) ? code : fallback;
}

function failStatus(code) {
  if (code === 'PAYLOAD_TOO_LARGE') return 413;
  if (/AUTH_REQUIRED/.test(code)) return 401;
  if (/GOVERNANCE_CONFIG|GOVERNANCE_DISABLED/.test(code)) return 503;
  if (/QUOTA_EXCEEDED/.test(code)) return 429;
  if (/EXPIRED/.test(code)) return 410;
  if (/MISMATCH|IMMUTABLE|CONFLICT/.test(code)) return 409;
  if (/NOT_FOUND/.test(code)) return 404;
  return 400;
}

function metadataOf(value) {
  const metadata = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  if (metadata.platform != null && !PLATFORMS.includes(metadata.platform)) throw new Error('PLATFORM_INVALID');
  if (metadata.captureType != null && !CAPTURE_TYPES.includes(metadata.captureType)) throw new Error('CAPTURE_TYPE_INVALID');
  if (metadata.localizationVersion !== LOCALIZATION_VERSION) throw new Error('LOCALIZATION_VERSION_MISMATCH');
  if (metadata.clientMetadata != null && (typeof metadata.clientMetadata !== 'object' || Array.isArray(metadata.clientMetadata))) {
    throw new Error('CLIENT_METADATA_INVALID');
  }
  return {
    platform: metadata.platform || null,
    captureType: metadata.captureType || null,
    localizationVersion: LOCALIZATION_VERSION,
    clientMetadata: metadata.clientMetadata || {}
  };
}

function requiredUuid(value, code = 'UUID_INVALID') {
  const normalized = String(value || '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)) throw new Error(code);
  return normalized;
}

function rotateSquare180(square) {
  if (!/^[a-h][1-8]$/.test(square || '')) return square;
  return String.fromCharCode(104 - (square.charCodeAt(0) - 97)) + (9 - Number(square[1]));
}

export function canonicalFeedbackSnapshot(sourceSnapshot) {
  const snapshot = createPublicPredictionSnapshot(sourceSnapshot);
  const inference = inferOrientation(snapshot.predictedFEN);
  const orientation = inference.recommendedOrientation;
  const rotated = orientation === 'black-bottom';
  return {
    ...snapshot,
    orientation: rotated ? 'black-at-bottom' : 'white-at-bottom',
    predictedFEN: inference.canonicalFens[orientation],
    squarePredictions: (rotated ? [...snapshot.squarePredictions].reverse() : snapshot.squarePredictions)
      .map((prediction) => ({
        ...prediction,
        square: rotated ? rotateSquare180(prediction.square) : prediction.square
      }))
  };
}

function requiredHash(value) {
  const normalized = String(value || '').toUpperCase();
  if (!/^[A-F0-9]{64}$/.test(normalized)) throw new Error('IMAGE_HASH_INVALID');
  return normalized;
}

function detectedImageType(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function evidenceFingerprint(record) {
  return sha256(stableJson({
    feedbackType: record.feedbackType,
    imageHash: record.imageHash || record.clientMetadata?.imageHash || null,
    modelVersion: record.modelVersion,
    originalFEN: record.originalFEN,
    correctedFEN: record.correctedFEN,
    localizationValid: record.localizationValid
  }));
}

export function createScannerPublicService({
  store = null,
  userStore = null,
  authenticate = authenticateRequest,
  rateLimit = checkRateLimit,
  env = process.env
} = {}) {
  const data = () => store || createScannerPublicSupabaseStore();
  const users = () => userStore || createBetaProgramStore();

  async function identity(req, required) {
    const auth = await authenticate(req);
    if (!auth.authenticated) {
      const credentialPresented = Boolean(req.headers?.authorization || req.headers?.Authorization);
      if (credentialPresented) throw new Error('AUTH_REQUIRED');
      if (required) throw new Error(auth.code === 'INVALID_TOKEN' ? 'AUTH_REQUIRED' : (auth.code || 'AUTH_REQUIRED'));
      return null;
    }
    const user = await users().getUserByClerkId(auth.userId);
    if (!user?.id && required) throw new Error('AUTH_ACCOUNT_REQUIRED');
    return user || null;
  }

  async function guard(req, res, { methods = ['POST'], auth = false, rateKind = null } = {}) {
    if (!publicScannerEnabled(env)) { reply(res, 404, { error: 'PUBLIC_BETA_DISABLED' }); return false; }
    if (!methods.includes(req.method)) { reply(res, 405, { error: 'METHOD_NOT_ALLOWED' }); return false; }
    if (!sameOrigin(req)) { reply(res, 403, { error: 'ORIGIN_REJECTED' }); return false; }
    try {
      const user = await identity(req, auth);
      if (rateKind) {
        const policy = mutationRatePolicy(rateKind, user, req, env);
        const allowance = rateLimit(policy.identifier, { windowMs: 60_000, max: policy.max, prefix: policy.prefix });
        res.setHeader('X-RateLimit-Limit', String(policy.max));
        res.setHeader('X-RateLimit-Remaining', String(allowance.remaining));
        if (!allowance.allowed) {
          res.setHeader('Retry-After', String(allowance.retryAfter || 60));
          reply(res, 429, { error: 'RATE_LIMITED', retryAfter: allowance.retryAfter || 60 });
          return false;
        }
      }
      if (['scan', 'feedback', 'failure'].includes(rateKind) && !resultsEnabled(env)) {
        reply(res, 503, { error: 'RESULTS_GOVERNANCE_DISABLED' }); return false;
      }
      if (['image', 'imageConsent'].includes(rateKind) && !imageGovernanceConfig(env)) {
        reply(res, 503, { error: 'IMAGE_GOVERNANCE_DISABLED' }); return false;
      }
      return { user };
    }
    catch (error) { const code = publicCode(error, 'AUTH_REQUIRED'); reply(res, failStatus(code), { error: code }); return false; }
  }

  async function authorizeImage(req, res) {
    return guard(req, res, { methods: ['PUT'], auth: true, rateKind: 'image' });
  }

  return Object.freeze({
    authorizeImage,
    async status(req, res) {
      publicHeaders(res);
      if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).end();
      return res.status(200).json({
        available: publicScannerEnabled(env),
        stage: 'public-beta',
        modelVersion: MODEL.version,
        localizationVersion: LOCALIZATION_VERSION,
        supportedImageTypes: [...SCANNER_PUBLIC.imageTypes],
        resultsSharingAvailable: resultsEnabled(env),
        imageSharingAvailable: Boolean(imageGovernanceConfig(env))
      });
    },
    async scan(req, res) {
      const access = await guard(req, res, { auth: true, rateKind: 'scan' }); if (!access) return;
      try {
        const body = jsonBody(req);
        const snapshot = createPublicPredictionSnapshot(body.snapshot);
        const snapshotHash = sha256(stableJson(snapshot));
        metadataOf(body.metadata);
        // Validation only. The snapshot commits together with its consent in feedback().
        return reply(res, 200, { accepted: true, persisted: false, scanId: snapshot.scanId, snapshotHash });
      } catch (error) {
        const code = publicCode(error, 'INVALID_SCAN');
        return reply(res, failStatus(code), { error: code });
      }
    },
    async feedback(req, res) {
      const access = await guard(req, res, { auth: true, rateKind: 'feedback' }); if (!access) return;
      try {
        const body = jsonBody(req);
        const snapshot = body.snapshot ? createPublicPredictionSnapshot(body.snapshot) : null;
        const metadata = snapshot ? metadataOf(body.metadata) : null;
        if (snapshot && snapshot.scanId !== body.feedback?.scanId) throw new Error('SCAN_CONTEXT_INVALID');
        const source = snapshot ? { snapshot, submitted_by: access.user.id } : await data().getScan(body.feedback?.scanId);
        if (!source?.snapshot) throw new Error('SCAN_NOT_FOUND');
        if (source.submitted_by !== access.user.id) throw new Error('FEEDBACK_SCAN_OWNERSHIP_INVALID');
        const record = createPublicFeedbackRecord({
          ...body.feedback,
          snapshot: canonicalFeedbackSnapshot(source.snapshot),
          clientMetadata: {
            ...(body.feedback?.clientMetadata || {}),
            sourceTrust: PUBLIC_FEEDBACK.sourceTrust,
            localizationVersion: LOCALIZATION_VERSION
          }
        });
        if (body.resultsConsentVersion !== SCANNER_PUBLIC.resultsConsentVersion
          || body.consentSource !== SCANNER_PUBLIC.consentSource
          || body.resultsPurpose !== SCANNER_PUBLIC.resultsPurpose) throw new Error('RESULTS_CONTRACT_REQUIRED');
        if (record.consent.shareCorrectionForImprovement !== true) throw new Error('RESULTS_CONSENT_REQUIRED');
        if (body.imageUploadId && !imageGovernanceConfig(env)) throw new Error('IMAGE_GOVERNANCE_DISABLED');
        const imageUploadId = body.imageUploadId == null ? null : requiredUuid(body.imageUploadId, 'IMAGE_UPLOAD_ID_INVALID');
        if (imageUploadId && record.consent.shareImageForImprovement !== true) throw new Error('IMAGE_CONSENT_REQUIRED');
        if (!imageUploadId && record.consent.shareImageForImprovement === true) throw new Error('IMAGE_UPLOAD_GRANT_REQUIRED');
        const payloadHash = sha256(stableJson(record));
        const result = await data().putFeedback({
          userId: access.user.id,
          snapshot, metadata, snapshotHash: snapshot ? sha256(stableJson(snapshot)) : null,
          feedback: record,
          payloadHash,
          imageUploadId,
          evidenceFingerprint: evidenceFingerprint(record),
          resultsConsentVersion: SCANNER_PUBLIC.resultsConsentVersion,
          consentSource: SCANNER_PUBLIC.consentSource
        });
        if (result?.accepted !== true) throw new Error('SUBMISSION_UNCONFIRMED');
        return reply(res, 200, {
          accepted: true,
          duplicate: result?.duplicate === true,
          // Only the idempotency result belongs to the submitter. Corpus matches are internal.
          feedbackId: record.feedbackId,
          certificationStatus: 'raw-unverified',
          payloadHash
        });
      } catch (error) {
        const code = publicCode(error, 'INVALID_FEEDBACK');
        return reply(res, failStatus(code), { error: code });
      }
    },
    async failure(req, res) {
      const access = await guard(req, res, { auth: true, rateKind: 'failure' }); if (!access) return;
      try {
        const body = jsonBody(req);
        const record = createPublicScanFailureRecord({
          ...(body.failure || {}),
          clientMetadata: {
            ...(body.failure?.clientMetadata || {}),
            sourceTrust: PUBLIC_FEEDBACK.sourceTrust,
            localizationVersion: LOCALIZATION_VERSION
          }
        });
        if (body.resultsConsentVersion !== SCANNER_PUBLIC.resultsConsentVersion
          || body.consentSource !== SCANNER_PUBLIC.consentSource
          || body.resultsPurpose !== SCANNER_PUBLIC.resultsPurpose) throw new Error('RESULTS_CONTRACT_REQUIRED');
        if (record.consent.shareCorrectionForImprovement !== true) throw new Error('RESULTS_CONSENT_REQUIRED');
        if (body.imageUploadId && !imageGovernanceConfig(env)) throw new Error('IMAGE_GOVERNANCE_DISABLED');
        const imageUploadId = body.imageUploadId == null ? null : requiredUuid(body.imageUploadId, 'IMAGE_UPLOAD_ID_INVALID');
        if (imageUploadId && record.consent.shareImageForImprovement !== true) throw new Error('IMAGE_CONSENT_REQUIRED');
        if (!imageUploadId && record.consent.shareImageForImprovement === true) throw new Error('IMAGE_UPLOAD_GRANT_REQUIRED');
        const payloadHash = sha256(stableJson(record));
        const result = await data().putFeedback({
          userId: access.user.id,
          feedback: record,
          payloadHash,
          imageUploadId,
          evidenceFingerprint: evidenceFingerprint(record),
          resultsConsentVersion: SCANNER_PUBLIC.resultsConsentVersion,
          consentSource: SCANNER_PUBLIC.consentSource
        });
        if (result?.accepted !== true) throw new Error('SUBMISSION_UNCONFIRMED');
        return reply(res, 200, {
          accepted: true,
          duplicate: result?.duplicate === true,
          feedbackId: record.feedbackId,
          certificationStatus: 'raw-unverified',
          payloadHash
        });
      } catch (error) {
        const code = publicCode(error, 'INVALID_SCAN_FAILURE');
        return reply(res, failStatus(code), { error: code });
      }
    },
    async imageConsent(req, res) {
      const access = await guard(req, res, { auth: true, rateKind: 'imageConsent' }); if (!access) return;
      try {
        const config = imageGovernanceConfig(env);
        if (!config) throw new Error('IMAGE_GOVERNANCE_DISABLED');
        const body = jsonBody(req);
        const uploadId = requiredUuid(body.uploadId, 'IMAGE_UPLOAD_ID_INVALID');
        const scanId = requiredUuid(body.scanId, 'SCAN_ID_INVALID');
        const feedbackId = body.feedbackId == null ? null : requiredUuid(body.feedbackId, 'FEEDBACK_ID_INVALID');
        const imageHash = requiredHash(body.imageHash);
        const byteSize = Number(body.byteSize);
        const contentType = String(body.contentType || '').toLowerCase();
        if (!Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > SCANNER_PUBLIC.maxImageBytes) throw new Error('IMAGE_SIZE_INVALID');
        if (!SCANNER_PUBLIC.imageTypes.includes(contentType)) throw new Error('IMAGE_TYPE_INVALID');
        if (body.purpose !== SCANNER_PUBLIC.imagePurpose
          || body.consentVersion !== SCANNER_PUBLIC.imageConsentVersion
          || body.consentSource !== SCANNER_PUBLIC.consentSource
          || body.rightsAttestation !== SCANNER_PUBLIC.imageRightsAttestation) {
          throw new Error('IMAGE_CONSENT_CONTRACT_INVALID');
        }
        if (feedbackId && !resultsEnabled(env)) throw new Error('RESULTS_GOVERNANCE_DISABLED');
        const result = await data().reserveImageUpload({
          userId: access.user.id, uploadId, scanId, feedbackId, imageHash, byteSize, contentType,
          purpose: SCANNER_PUBLIC.imagePurpose,
          consentVersion: SCANNER_PUBLIC.imageConsentVersion,
          consentSource: SCANNER_PUBLIC.consentSource,
          rightsAttestation: SCANNER_PUBLIC.imageRightsAttestation,
          ...config
        });
        if (result?.accepted !== true || !result.upload_id) throw new Error('IMAGE_UPLOAD_UNCONFIRMED');
        return reply(res, 201, {
          accepted: true,
          duplicate: result?.duplicate === true,
          uploadId: result?.upload_id || result?.uploadId || uploadId,
          alreadyBound: result?.duplicate === true && result?.expires_at === null,
          expiresAt: result?.expires_at || result?.expiresAt || null
        });
      } catch (error) {
        const code = publicCode(error, 'IMAGE_CONSENT_INVALID');
        return reply(res, failStatus(code), { error: code });
      }
    },
    async image(req, res, options = {}) {
      const access = options.access || await authorizeImage(req, res); if (!access) return;
      if (!imageGovernanceConfig(env)) return reply(res, 503, { error: 'IMAGE_GOVERNANCE_DISABLED' });
      let uploadId = null;
      let claimed = false;
      try {
        uploadId = requiredUuid(req.headers['x-caissa-upload-id'], 'IMAGE_UPLOAD_ID_INVALID');
        const contentType = String(req.headers['content-type'] || '').split(';')[0].toLowerCase();
        if (!SCANNER_PUBLIC.imageTypes.includes(contentType)) throw new Error('IMAGE_TYPE_INVALID');
        const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
        if (!bytes.length || bytes.length > SCANNER_PUBLIC.maxImageBytes) throw new Error('IMAGE_SIZE_INVALID');
        if (detectedImageType(bytes) !== contentType) throw new Error('IMAGE_TYPE_MISMATCH');
        const imageHash = sha256(bytes);
        if (requiredHash(req.headers['x-caissa-image-sha256']) !== imageHash) throw new Error('IMAGE_HASH_MISMATCH');
        if (!imageGovernanceConfig(env)) throw new Error('IMAGE_GOVERNANCE_DISABLED');
        const claim = await data().claimImageUpload({
          userId: access.user.id, uploadId, imageHash, byteSize: bytes.length, contentType
        });
        const expectedKey = `${access.user.id}/${imageHash.slice(0, 2)}/${imageHash}`;
        if (claim?.duplicate === true) {
          if (claim.object_key !== expectedKey
            || claim.storage_reference !== 'supabase://scanner-public-feedback-images/' + expectedKey) {
            throw new Error('IMAGE_UPLOAD_OBJECT_KEY_INVALID');
          }
          return reply(res, 200, { accepted: true, duplicate: true, imageHash, uploadId });
        }
        claimed = true;
        const objectKey = claim?.object_key || claim?.objectKey;
        if (objectKey !== expectedKey) throw new Error('IMAGE_UPLOAD_OBJECT_KEY_INVALID');
        const storageReference = await data().putImage({ objectKey, bytes, contentType });
        const completed = await data().completeImageUpload({ userId: access.user.id, uploadId, storageReference });
        if (completed?.upload_id !== uploadId || !['uploaded', 'bound'].includes(completed.status)
          || completed.storage_reference !== storageReference) throw new Error('IMAGE_UPLOAD_UNCONFIRMED');
        return reply(res, 200, { accepted: true, duplicate: false, imageHash, uploadId });
      } catch (error) {
        const code = claimed ? 'IMAGE_UPLOAD_UNCONFIRMED' : publicCode(error, 'INVALID_IMAGE');
        if (claimed && uploadId) {
          try { await data().failImageUpload({ userId: access.user.id, uploadId, failureCode: 'UPLOAD_UNCONFIRMED' }); }
          catch (_) { /* preserve the primary upload failure */ }
        }
        return reply(res, failStatus(code), { error: code });
      }
    }
  });
}

export { LOCALIZATION_VERSION };

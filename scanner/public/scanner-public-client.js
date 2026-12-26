import {
  MODEL,
  analyzeStructuralPosition,
  createPublicFeedbackRecord,
  createPublicPredictionSnapshot,
  createPublicScanFailureRecord
} from './scanner-public-contract.js';
import { randomUuid, sha256Hex } from '../beta/scanner-beta-crypto.js';
import { inferOrientation } from '../orientation/scanner-orientation-inference.js';

const RECOGNITION_TIMEOUT_MS = 25_000;
const LOCALIZATION_VERSION = 'caissa-scanner-board-localizer/4';
const SUPPORTED = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXTENSIONS = Object.freeze({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' });
const HEIC = new Set(['image/heic', 'image/heif', 'image/x-heic', 'image/x-heif']);
const RESULTS_PURPOSE = 'scanner-recognition-improvement-review';
const RESULTS_CONSENT_VERSION = 'caissa-scanner-results-consent/1';
const IMAGE_PURPOSE = 'scanner-photo-improvement-review';
const IMAGE_CONSENT_VERSION = 'caissa-scanner-image-review-consent/1';
const IMAGE_RIGHTS_ATTESTATION = 'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW';
const CONSENT_SOURCE = 'scanner-review-consent-panel';
const MAX_IMAGE_BYTES = 12_000_000;
const resultsReceipt = Object.freeze({
  resultsConsentVersion: RESULTS_CONSENT_VERSION, consentSource: CONSENT_SOURCE, resultsPurpose: RESULTS_PURPOSE
});
const feedbackIdsByScan = new Map();
const receiptTimes = new Map();

function submissionTime(id) {
  if (!receiptTimes.has(id)) receiptTimes.set(id, new Date().toISOString());
  return receiptTimes.get(id);
}

function currentOwner() {
  const auth = globalThis.CAISSA_AUTH;
  if (!auth?.isSignedIn || !auth.userId) throw typedError('AUTH_REQUIRED');
  return auth.userId;
}

function checkOwner(owner) {
  if (owner && currentOwner() !== owner) throw typedError('AUTH_ACCOUNT_CHANGED');
}

function feedbackIdForScan(scanId) {
  if (!feedbackIdsByScan.has(scanId)) feedbackIdsByScan.set(scanId, randomUuid());
  return feedbackIdsByScan.get(scanId);
}

function typedError(code, details = {}) {
  const error = new Error(code);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function extensionOf(name) {
  return String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
}

export function resolvePublicImage(file) {
  if (!file) throw typedError('IMAGE_REQUIRED');
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw typedError('IMAGE_READ_FAILED');
  if (file.size > MAX_IMAGE_BYTES) throw typedError('IMAGE_TOO_LARGE');
  const declaredType = String(file.type || '').trim().toLowerCase();
  const extension = extensionOf(file.name);
  if (HEIC.has(declaredType) || ['heic', 'heif'].includes(extension)) throw typedError('UNSUPPORTED_HEIC');
  const sourceImageType = SUPPORTED.has(declaredType) ? declaredType : (!declaredType ? EXTENSIONS[extension] : null);
  if (!sourceImageType) throw typedError('UNSUPPORTED_IMAGE');
  return Object.freeze({
    blob: declaredType === sourceImageType ? file : file.slice(0, file.size, sourceImageType),
    sourceImageType,
    metadata: Object.freeze({ declaredType: declaredType || null, extension: extension || null, size: file.size })
  });
}

async function readPublicImageBytes(file) {
  try { return await file.arrayBuffer(); }
  catch (_) { throw typedError('IMAGE_READ_FAILED'); }
}

export async function publicImageHash(file) {
  resolvePublicImage(file);
  return sha256Hex(await readPublicImageBytes(file));
}

function rgbaBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let value = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(value);
}

async function responseBody(response) {
  try { return await response.json(); }
  catch (_) { return {}; }
}

export async function scannerAuthorizationHeaders(auth = globalThis.CAISSA_AUTH) {
  if (!auth?.isLoaded || !auth?.isSignedIn) return {};
  if (typeof auth.getToken !== 'function') throw typedError('AUTH_REQUIRED');
  const token = await auth.getToken();
  if (typeof token !== 'string' || !token.trim()) throw typedError('AUTH_REQUIRED');
  return { Authorization: `Bearer ${token.trim()}` };
}

function responseError(response, body) {
  const server = String(body?.error || '').toUpperCase();
  if (response.status === 401) return typedError('AUTH_REQUIRED');
  if (response.status === 403) return typedError(server || 'ACCESS_DENIED');
  if (response.status === 404) return typedError('PUBLIC_BETA_DISABLED');
  if (response.status === 413) return typedError('PAYLOAD_TOO_LARGE');
  if (response.status === 429) return typedError(server.startsWith('IMAGE_') ? server : 'RATE_LIMITED', {
    retryAfter: response.headers.get('Retry-After')
  });
  if (response.status === 504) return typedError('TIMEOUT');
  if (server === 'MODEL_INTEGRITY_FAILURE' || server === 'INFERENCE_FAILURE') return typedError(server);
  return typedError(server || 'SERVICE_UNAVAILABLE');
}

async function requestHeaders(required) {
  if (!required) return scannerAuthorizationHeaders();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(typedError('AUTH_REQUIRED')), 10000);
  });
  try {
    await Promise.race([globalThis.CAISSA_AUTH?.whenReady?.(), deadline]);
    const headers = await Promise.race([scannerAuthorizationHeaders(), deadline]);
    if (!headers.Authorization) throw typedError('AUTH_REQUIRED');
    return headers;
  } finally {
    clearTimeout(timer);
  }
}

async function jsonRequest(endpoint, { method = 'POST', body, signal, authenticated = false, owner } = {}) {
  let response;
  try {
    const authorization = await requestHeaders(authenticated);
    checkOwner(owner);
    response = await fetch(endpoint, {
      method,
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        ...authorization
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || AbortSignal.timeout(25000)
    });
  } catch (error) {
    if (authenticated && error?.name === 'TimeoutError') throw typedError('SUBMISSION_UNCONFIRMED');
    if (error?.name === 'AbortError') throw error;
    if (error?.code?.startsWith('AUTH_')) throw error;
    throw typedError(authenticated ? 'SUBMISSION_UNCONFIRMED' : 'NETWORK_FAILURE');
  }
  const value = await responseBody(response);
  if (!response.ok) throw responseError(response, value);
  if (authenticated && value?.accepted !== true) throw typedError('SUBMISSION_UNCONFIRMED');
  return value;
}

async function recognizeCanonicalBoard(request, parentSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  parentSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, RECOGNITION_TIMEOUT_MS);
  try {
    return await jsonRequest('/api/scanner/public/recognize', { body: request, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw typedError('TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', abort);
  }
}

export async function recognizePublicPosition({ file, prepared, captureType, orientation = 'white-at-bottom', signal }) {
  const selected = resolvePublicImage(file);
  const imageHash = await publicImageHash(file);
  const scanId = randomUuid();
  try {
    const prediction = await recognizeCanonicalBoard({
      schemaVersion: 'caissa-scanner-beta-recognition-request/1',
      boardEncoding: 'rgba8',
      boardWidth: 512,
      boardHeight: 512,
      sourceImageType: selected.sourceImageType,
      boardRgbaBase64: rgbaBase64(prepared.board.pixels),
      orientation
    }, signal);
    const snapshot = createPublicPredictionSnapshot({
      scanId,
      timestamp: new Date().toISOString(),
      imageHash,
      orientation,
      detectedCorners: prepared.board.corners,
      predictedFEN: prediction.predictedFEN,
      squarePredictions: prediction.squarePredictions,
      modelVersion: prediction.modelVersion,
      modelChecksum: prediction.modelChecksum,
      occupancyThreshold: prediction.occupancyThreshold
    });
    // The prediction snapshot remains the immutable raw white-mapped evidence.
    // Orientation inference produces separate canonical hypotheses and never mutates it.
    const orientationInference = inferOrientation(snapshot.predictedFEN);
    // Recognition stays ephemeral. A durable snapshot is created only if an
    // authenticated user later submits optional feedback.
    return Object.freeze({ snapshot, orientationInference, imageHash, sourceImageType: selected.sourceImageType, selected });
  } catch (error) {
    error.publicFailureContext = Object.freeze({ scanId, imageHash, captureType, orientation, selected });
    throw error;
  }
}

export async function createPublicFailureContext(file, captureType, orientation = 'white-at-bottom') {
  const selected = resolvePublicImage(file);
  return Object.freeze({
    scanId: randomUuid(),
    imageHash: await publicImageHash(file),
    captureType,
    orientation,
    selected
  });
}

async function validateFeedbackScan(snapshot, captureType, owner) {
  const context = {
    snapshot,
    metadata: {
      platform: null,
      captureType,
      localizationVersion: LOCALIZATION_VERSION,
      clientMetadata: { viewport: { width: innerWidth, height: innerHeight }, persistencePurpose: 'optional-feedback' }
    }
  };
  await jsonRequest('/api/scanner/public/scan', { body: context, authenticated: true, owner });
  return context;
}

async function uploadConsentedImage(file, imageHash, scanId, feedbackId, sourceImageRightsConfirmed, owner = currentOwner()) {
  if (sourceImageRightsConfirmed !== true) throw typedError('IMAGE_RIGHTS_ATTESTATION_REQUIRED');
  const selected = resolvePublicImage(file);
  if (await publicImageHash(file) !== imageHash) throw typedError('IMAGE_RESELECT_MISMATCH');
  const uploadId = randomUuid();
  const grant = await jsonRequest('/api/scanner/public/image-consent', { body: {
    uploadId,
    scanId,
    feedbackId,
    imageHash,
    byteSize: selected.blob.size,
    contentType: selected.sourceImageType,
    purpose: IMAGE_PURPOSE,
    consentVersion: IMAGE_CONSENT_VERSION,
    consentSource: CONSENT_SOURCE,
    rightsAttestation: IMAGE_RIGHTS_ATTESTATION
  }, authenticated: true, owner });
  checkOwner(owner);
  if (!grant.accepted || !grant.uploadId) throw typedError('IMAGE_UPLOAD_UNCONFIRMED');
  const grantedUploadId = grant.uploadId;
  if (grant.alreadyBound === true) return Object.freeze({ uploadId: grantedUploadId, scanId, feedbackId });
  const expiresAt = Date.parse(grant.expiresAt);
  const authorization = await requestHeaders(true);
  checkOwner(owner);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw typedError('IMAGE_UPLOAD_GRANT_EXPIRED');
  let response;
  try {
    response = await fetch('/api/scanner/public/image', {
      method: 'PUT',
      credentials: 'omit',
      headers: {
        'Content-Type': selected.sourceImageType,
        'X-Caissa-Image-Sha256': imageHash,
        'X-Caissa-Upload-Id': grantedUploadId,
        ...authorization
      },
      signal: AbortSignal.timeout(25000),
      body: selected.blob
    });
  } catch (_) {
    throw typedError('IMAGE_UPLOAD_UNCONFIRMED');
  }
  const value = await responseBody(response);
  if (!response.ok) throw responseError(response, value);
  if (value.accepted !== true) throw typedError('IMAGE_UPLOAD_UNCONFIRMED');
  checkOwner(owner);
  return Object.freeze({ uploadId: grantedUploadId, scanId, feedbackId });
}

export async function submitOriginalPhotoContribution({ snapshot, context, file, sourceImageRightsConfirmed = false }) {
  const scanId = snapshot?.scanId || context?.scanId;
  const imageHash = snapshot?.imageHash || context?.imageHash;
  if (!scanId || !imageHash) throw typedError('SCAN_CONTEXT_REQUIRED');
  const upload = await uploadConsentedImage(
    file,
    imageHash,
    scanId,
    null,
    sourceImageRightsConfirmed
  );
  return Object.freeze({
    accepted: true,
    contribution: 'original-photo',
    scanId,
    uploadId: upload.uploadId,
    certificationStatus: null,
    trainingEligible: false
  });
}

function rotateSquare180(square) {
  if (!/^[a-h][1-8]$/.test(square || '')) return square;
  return String.fromCharCode(104 - (square.charCodeAt(0) - 97)) + (9 - Number(square[1]));
}

function canonicalFeedbackSnapshot(snapshot, orientationInference) {
  if (!orientationInference) return snapshot;
  const orientation = orientationInference.recommendedOrientation;
  const rotated = orientation === 'black-bottom';
  return {
    ...snapshot,
    orientation: rotated ? 'black-at-bottom' : 'white-at-bottom',
    predictedFEN: orientationInference.canonicalFens[orientation],
    squarePredictions: (rotated ? [...snapshot.squarePredictions].reverse() : snapshot.squarePredictions).map((prediction) => ({
      ...prediction,
      square: rotated ? rotateSquare180(prediction.square) : prediction.square
    }))
  };
}

export async function submitPublicFeedback({
  snapshot,
  correctedFEN,
  feedbackType,
  captureType,
  file,
  orientationCorrectionApplied = false,
  orientationInference = null,
  userOrientationOverride = false,
  finalCanonicalOrientation = null,
  shareCorrectionForImprovement,
  shareImageForImprovement,
  sourceImageRightsConfirmed = false
}) {
  const owner = currentOwner();
  if (shareCorrectionForImprovement !== true) throw typedError('RESULTS_CONSENT_REQUIRED');
  const consent = { shareCorrectionForImprovement, shareImageForImprovement };
  const feedbackSnapshot = canonicalFeedbackSnapshot(snapshot, orientationInference);
  const feedbackId = feedbackIdForScan(snapshot.scanId);
  const record = createPublicFeedbackRecord({
    feedbackId,
    createdAt: submissionTime(feedbackId),
    snapshot: feedbackSnapshot,
    feedbackType,
    correctedFEN: feedbackType === 'LOCALIZATION_FAILURE' ? null : correctedFEN,
    finalPositionConfirmed: !['LOCALIZATION_FAILURE', 'SCAN_FAILURE'].includes(feedbackType),
    localizationValid: feedbackType !== 'LOCALIZATION_FAILURE',
    consent,
    platform: null,
    captureType,
    clientMetadata: {
      viewport: { width: innerWidth, height: innerHeight },
      localizationVersion: LOCALIZATION_VERSION,
      orientationCorrectionApplied: orientationCorrectionApplied === true,
      orientationDiagnostic: orientationCorrectionApplied === true ? 'CANONICAL_180_ROTATION' : null,
      orientationReviewRequired: orientationCorrectionApplied === true
        || orientationInference?.orientationConfidence === 'LOW_AMBIGUOUS'
        || userOrientationOverride === true,
      orientationInferenceVersion: orientationInference?.orientationInferenceVersion || null,
      whiteBottomScore: orientationInference?.whiteBottomScore ?? null,
      blackBottomScore: orientationInference?.blackBottomScore ?? null,
      recommendedOrientation: orientationInference?.recommendedOrientation || null,
      orientationConfidence: orientationInference?.orientationConfidence || null,
      orientationEvidence: orientationInference?.orientationEvidence || [],
      originalDetectedOrientation: snapshot.orientation,
      userOrientationOverride: userOrientationOverride === true,
      finalCanonicalOrientation,
      rawRecognitionFEN: snapshot.predictedFEN,
      rawRecognitionOrientation: snapshot.orientation,
      trainingTruthPolicy: orientationCorrectionApplied === true
        || orientationInference?.orientationConfidence === 'LOW_AMBIGUOUS'
        || userOrientationOverride === true ? 'ORIENTATION_REVIEW_ONLY' : 'STANDARD',
      consentPurpose: RESULTS_PURPOSE,
      consentVersion: RESULTS_CONSENT_VERSION,
      consentSource: CONSENT_SOURCE
    }
  });
  const context = await validateFeedbackScan(snapshot, captureType, owner);
  const imageUpload = shareImageForImprovement
    ? await uploadConsentedImage(file, snapshot.imageHash, snapshot.scanId, feedbackId, sourceImageRightsConfirmed, owner)
    : null;
  try {
    return await jsonRequest('/api/scanner/public/feedback', {
      owner, body: { ...context, ...resultsReceipt, feedback: record, imageUploadId: imageUpload?.uploadId || null },
      authenticated: true
    });
  } catch (error) {
    if (imageUpload) error.photoUploaded = true;
    throw error;
  }
}

export async function submitPublicFailure({ context, error, file, shareCorrectionForImprovement, shareImageForImprovement, sourceImageRightsConfirmed = false }) {
  const normalized = normalizeFailure(error);
  const owner = currentOwner();
  if (shareCorrectionForImprovement !== true) throw typedError('RESULTS_CONSENT_REQUIRED');
  const consent = { shareCorrectionForImprovement, shareImageForImprovement };
  const feedbackId = feedbackIdForScan(context.scanId);
  const record = createPublicScanFailureRecord({
    feedbackId,
    scanId: context.scanId,
    createdAt: submissionTime(feedbackId),
    imageHash: context.imageHash,
    modelVersion: MODEL.version,
    modelChecksum: MODEL.checksum,
    occupancyThreshold: MODEL.occupancyThreshold,
    orientation: context.orientation,
    consent,
    platform: null,
    captureType: context.captureType,
    clientMetadata: { localizationVersion: LOCALIZATION_VERSION },
    failureStage: normalized.stage,
    errorCode: normalized.code
  });
  const imageUpload = shareImageForImprovement
    ? await uploadConsentedImage(file, context.imageHash, context.scanId, feedbackId, sourceImageRightsConfirmed, owner)
    : null;
  try {
    return await jsonRequest('/api/scanner/public/failure', {
      owner, body: { ...resultsReceipt, failure: record, imageUploadId: imageUpload?.uploadId || null },
      authenticated: true
    });
  } catch (error) {
    if (imageUpload) error.photoUploaded = true;
    throw error;
  }
}

export function normalizeFailure(error) {
  const raw = String(error?.code || error?.message || 'DECODE_FAILURE').toUpperCase();
  if (/HEIC|HEIF|UNSUPPORTED/.test(raw)) return { code: 'UNSUPPORTED_IMAGE', stage: 'unsupported-input' };
  if (/NO-BOARD|NO_BOARD|LOCALIZATION|AMBIGUOUS|GRID|QUAD|HOMOGRAPHY|BOARD/.test(raw)) return { code: raw.replace(/[^A-Z0-9_-]/g, '_').slice(0, 80), stage: 'localization' };
  if (/RATE/.test(raw)) return { code: 'RATE_LIMITED', stage: 'rate-limit' };
  if (/AUTH|ACCESS/.test(raw)) return { code: raw.replace(/[^A-Z0-9_-]/g, '_').slice(0, 80), stage: 'authorization' };
  if (/NETWORK/.test(raw)) return { code: 'NETWORK_FAILURE', stage: 'network' };
  if (/INFERENCE|MODEL/.test(raw)) return { code: raw.replace(/[^A-Z0-9_-]/g, '_').slice(0, 80), stage: 'classifier' };
  return { code: raw.replace(/[^A-Z0-9_-]/g, '_').slice(0, 80), stage: /DECODE/.test(raw) ? 'decode' : 'service' };
}

export function publicErrorMessage(error) {
  const code = normalizeFailure(error).code;
  if (error?.photoUploaded === true) return 'Your photo was stored privately. The results submission is unconfirmed. Retry or contact privacy@caissa-chess.org.';
  if (code === 'SUBMISSION_UNCONFIRMED') return 'Submission could not be confirmed. Check your account before retrying.';
  if (code === 'UNSUPPORTED_IMAGE') return 'This format is not supported. Choose a JPEG, PNG, or WebP image. HEIC and HEIF are not supported yet.';
  if (code === 'IMAGE_TOO_LARGE' || code === 'PAYLOAD_TOO_LARGE' || code === 'IMAGE_SIZE_INVALID') return 'That image is too large. Choose a JPEG, PNG, or WebP image smaller than 12 MB.';
  if (code === 'IMAGE_READ_FAILED' || code === 'IMAGE_REQUIRED') return 'Safari could not read the selected file. Reselect the original photo without restarting this scan.';
  if (/IMAGE_TYPE|IMAGE_HASH|UNSUPPORTED/.test(code)) return 'The selected file is not a valid supported image. Choose the original JPEG, PNG, or WebP photo.';
  if (code === 'RATE_LIMITED') return 'Too many scan attempts. Wait a moment, then try again.';
  if (code === 'IMAGE_USER_COUNT_QUOTA_EXCEEDED') return 'Another private photo upload is still in progress. Wait a moment, retry, or continue without sharing.';
  if (code === 'IMAGE_STORAGE_QUOTA_EXCEEDED' || code === 'IMAGE_USER_BYTES_QUOTA_EXCEEDED' || code === 'IMAGE_PROJECT_BYTES_QUOTA_EXCEEDED') return 'The private photo storage limit is currently reached. Continue without sharing or contact privacy@caissa-chess.org for help.';
  if (code === 'AUTH_ACCOUNT_CHANGED') return 'Your account changed. Restart this scan before sharing.';
  if (code === 'IMAGE_RESELECT_MISMATCH') return 'Reselect the original photo. This file does not match your scan.';
  if (code === 'IMAGE_UPLOAD_GRANT_EXPIRED') return 'This photo permission expired. Check your choices before retrying.';
  if (code === 'IMAGE_UPLOAD_GRANT_INACTIVE' || code === 'RESULTS_CONSENT_BINDING_CONFLICT') return 'This permission was withdrawn or is inactive. No new review is allowed.';
  if (code === 'IMAGE_UPLOAD_UNCONFIRMED' || code === 'IMAGE_UPLOAD_INTERRUPTED') return 'The upload was interrupted. A private copy may exist. Retry this submission or contact privacy@caissa-chess.org.';
  if (code === 'AUTH_REQUIRED') return 'Sign in to send optional Scanner feedback.';
  if (code === 'PUBLIC_BETA_DISABLED') return 'Scanner is temporarily paused. Please try again later.';
  if (/IMAGE_(UPLOAD|GOVERNANCE|CONSENT)|SCANNER_PUBLIC_IMAGE/.test(code)) return 'Private photo upload is unavailable right now. Keep this panel open and retry, or continue without sharing.';
  if (/FEEDBACK|CONFIRMED_CORRECT_CHANGED|CORRECTION_DIFF|SCAN_NOT_FOUND/.test(code)) return 'Feedback could not be saved. Retry this submission or close the panel.';
  if (/NO_BOARD|LOCALIZATION|AMBIGUOUS|GRID|QUAD|HOMOGRAPHY|BOARD/.test(code)) return 'The board could not be detected reliably. Try a clearer image with the full 2D board visible.';
  if (/INFERENCE|MODEL|SERVICE|TIMEOUT/.test(code)) return 'Recognition is temporarily unavailable. Please try again.';
  if (code === 'NETWORK_FAILURE') return 'Could not reach Scanner. Check your connection and try again.';
  return 'Could not read that image. Choose another JPEG, PNG, or WebP image.';
}

export async function publicStatus() {
  try {
    const response = await fetch('/api/scanner/public/status', { credentials: 'omit' });
    return response.ok ? { known: true, ...(await response.json()) } : { known: false };
  } catch (_) { return { known: false }; }
}

export { MODEL, LOCALIZATION_VERSION, analyzeStructuralPosition };

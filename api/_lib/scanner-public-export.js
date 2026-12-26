// Static exports cannot observe subsequent withdrawals. Never emit payloads,
// object paths or identities from a stale review snapshot.
export function buildPublicFeedbackExport(records = []) {
  return Object.freeze({
    dryRun: true, eligible: Object.freeze([]),
    rejected: Object.freeze(records.map(() => ({ reason: 'SCANNER_EXPORT_DISABLED' })))
  });
}

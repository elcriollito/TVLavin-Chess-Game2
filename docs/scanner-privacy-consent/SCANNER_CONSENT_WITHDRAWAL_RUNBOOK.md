# Scanner Optional-Consent Withdrawal Runbook

Status: staging design; production execution is not authorized.

1. Authenticate the requester through the CAISSA account and the verified contact channel. Do not rely on an unauthenticated scan identifier alone.
2. Resolve only consent records owned by that account and the identified scan, feedback or upload.
3. Mark the applicable consent record with `withdrawn_at` and the approved withdrawal source through a future reviewed service operation. Never rewrite append-only feedback or certification history directly.
4. Prevent future owner-review, certification, export and training eligibility for the withdrawn purpose.
5. For original-photo withdrawal, record a hold only. A separate approval must precede any Storage API cleanup or reconciliation. Do not delete rows directly from `storage.objects`.
6. For results withdrawal, exclude the raw contribution from future review/export while retaining only the minimum audit record required to prove the request and action.
7. Record limitations accurately: backup propagation and previously completed authorized processing may not be reversible immediately.
8. Notify the requester only after the database and Storage outcomes are verified. Do not claim universal deletion from configuration changes alone.

## December recovery rehearsal

The four migrations 20261224010000 through 20261224010300 follow the existing public beta schema. Run the governance rehearsal after the first, then the privacy rehearsal after the fourth. The first three supersede the unapplied October files from #103 on a clean baseline. A disposable identity rehearsal already contains similar objects under different versions. Compare its catalog separately and never blindly replay or rename applied history.

After independently verifying the request, an authorized operator uses the service-only withdraw_scanner_consent RPC with the internal owner UUID, consent UUID and verified source. Keep each permission separate. HOLD_RESULTS quarantines the case. HOLD_SHARED_OBJECT blocks physical removal. PENDING_DELETION_REVIEW is a dry run. Recheck references, other grants, legal holds and in-flight writes under a maintenance fence before any separately authorized cleanup. Reconcile storage, failed uploads and quotas again afterwards. Do not issue further URLs. Already issued URLs may last another 60 seconds. Do not rely on withdrawal to revoke a link immediately.

The review client depends on scanner_reviewable_feedback. Keep image collection, export and training off. Before rollout, reconcile all legacy review paths and service-role access, confirm retention periods and audit the operator workflow. A rollback disables contribution and review first and leaves the ledger, holds and objects intact. Never restore a reviewer that ignores withdrawal records.

## Ordered cutover (not authorized)

Freeze contribution and reviewer writers, including old aliases, and preserve verified database and private object backups. Compare the catalog, effective privileges, RLS, bucket policies, immutable version history and Account Control signatures. Run only these four pending versions on a clone first. The v01 already deployed under another timestamp is a prerequisite, never an extra migration. Do not run a directory-wide push. Intermediate states accept no traffic. A failed transaction rolls back. Compare the stage marker, history and catalog before resuming the next unapplied file. Never replay a committed step.

Keep the historical rehearsal isolated, immutable and outside the release path. Its older tables lack the Account Control protection and a compatible failure contract. Preserve the ledger and reconcile object references offline. Use a fresh Account Control baseline for the candidate. Any future transfer needs a separately reviewed, additive mapping with holds on every unverified item.

After 010300 the service reads only the filtered view for review. Existing unconsented rows are quarantined. Optional results and the consent record commit in one RPC. CAISSA_SCANNER_GOVERNANCE_EXPORT defaults off for v01 compatibility. Enable it only after verifying the new owner RPC, before accepting any contributions, and keep it available for withdrawals and owner access during rollback. This flag never enables collection. Disable all review and collection routes before rollback. Never revert the ledger or ACLs. A restore must replay any later withdrawals before serving reads and reconcile uncertain writes against private Storage.

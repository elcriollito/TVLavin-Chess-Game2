# Scanner Optional-Consent Withdrawal Runbook

Status: staging design; production execution is not authorized.

1. Authenticate the requester through the CAISSA account and the verified contact channel. Do not rely on an unauthenticated scan identifier alone.
2. Resolve only consent records owned by that account and the identified scan, feedback or upload.
3. Mark the applicable consent record with `withdrawn_at` and the approved withdrawal source through a future reviewed service operation. Never rewrite append-only feedback or certification history directly.
4. Prevent future owner-review, certification, export and training eligibility for the withdrawn purpose.
5. For original-photo withdrawal, schedule deletion through the Storage API and then reconcile the governed upload record. Do not delete rows directly from `storage.objects`.
6. For results withdrawal, exclude the raw contribution from future review/export while retaining only the minimum audit record required to prove the request and action.
7. Record limitations accurately: backup propagation and previously completed authorized processing may not be reversible immediately.
8. Notify the requester only after the database and Storage outcomes are verified. Do not claim universal deletion from configuration changes alone.

## December recovery rehearsal

The four migrations 20261224010000 through 20261224010300 follow the existing public beta schema. Run the governance rehearsal after the first, then the privacy rehearsal after the fourth. The first three supersede the unapplied October files from #103 on a clean baseline. A disposable identity rehearsal already contains similar objects under different versions. Compare its catalog separately and never blindly replay or rename applied history.

After independently verifying the request, an authorized operator uses the service-only withdraw_scanner_consent RPC with the internal owner UUID, consent UUID and verified source. Keep each permission separate. HOLD_RESULTS quarantines the case. HOLD_SHARED_OBJECT blocks physical removal. PENDING_DELETION_REVIEW is a dry run. Recheck references, other grants, legal holds and in-flight writes under a maintenance fence before any separately authorized cleanup. Reconcile storage, failed uploads and quotas again afterwards. Do not issue further URLs. Already issued URLs may last another 60 seconds. Do not rely on withdrawal to revoke a link immediately.

The review client depends on scanner_reviewable_feedback. Keep image collection, export and training off. Before rollout, reconcile all legacy review paths and service-role access, confirm retention periods and audit the operator workflow. A rollback disables contribution and review first and leaves the ledger, holds and objects intact. Never restore a reviewer that ignores withdrawal records.

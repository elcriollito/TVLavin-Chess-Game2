\set ON_ERROR_STOP on

begin;

insert into public.users(id, clerk_id) values
  ('31111111-1111-4111-8111-111111111111', 'scanner_privacy_rehearsal_1'),
  ('32222222-2222-4222-8222-222222222222', 'scanner_privacy_rehearsal_2');

do $$
declare
  scan_submission record;
  photo_reservation record;
  photo_claim record;
  photo_completion public.scanner_public_image_upload_grants;
begin
  select * into scan_submission from public.submit_scanner_public_scan(
    '31111111-1111-4111-8111-111111111111',
    jsonb_build_object(
      'scanId', '33333333-3333-4333-8333-333333333333',
      'timestamp', '2026-10-28T01:30:00Z',
      'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
      'modelChecksum', '90D06A3C1AAC934188CBA5EEB4B68D51AC64C815351BFE372F2215101DD7209E',
      'occupancyThreshold', 0.99,
      'imageHash', repeat('A', 64)
    ),
    repeat('B', 64),
    jsonb_build_object('localizationVersion', 'caissa-scanner-board-localizer/4')
  );
  if not scan_submission.accepted or scan_submission.duplicate then
    raise exception 'SCAN_SUBMISSION_ASSERTION_FAILED';
  end if;

  begin
    perform public.submit_scanner_public_scan('32222222-2222-4222-8222-222222222222',
      s.snapshot, s.snapshot_hash) from public.scanner_public_scans s
      where s.scan_id='33333333-3333-4333-8333-333333333333';
    raise exception 'CROSS_ACCOUNT_SNAPSHOT_ACCEPTED';
  exception when others then
    if sqlerrm <> 'SCAN_OWNER_OR_HASH_INVALID' then raise; end if;
  end;
  -- Photo-only consent: no feedback ID is needed and no feedback row is made.
  select * into photo_reservation from public.reserve_scanner_public_image_upload_v03(
    '31111111-1111-4111-8111-111111111111',
    '34444444-4444-4444-8444-444444444444',
    '33333333-3333-4333-8333-333333333333',
    null,
    'scanner-photo-improvement-review',
    'caissa-scanner-image-review-consent/1',
    'scanner-review-consent-panel',
    'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',
    repeat('A', 64), 2048, 'image/jpeg', 900, 4, 12000000, 24000000
  );
  if not photo_reservation.accepted or photo_reservation.duplicate
    or photo_reservation.object_key <> '31111111-1111-4111-8111-111111111111/AA/' || repeat('A', 64) then
    raise exception 'PHOTO_ONLY_RESERVATION_ASSERTION_FAILED';
  end if;

  begin
    perform public.claim_scanner_public_image_upload(null,photo_reservation.upload_id,repeat('A',64),2048,'image/jpeg');
    raise exception 'NULL_CLAIM_ACCEPTED';
  exception when others then
    if sqlerrm <> 'IMAGE_UPLOAD_GRANT_MISMATCH' then raise; end if;
  end;
  select * into photo_claim from public.claim_scanner_public_image_upload(
    '31111111-1111-4111-8111-111111111111',
    photo_reservation.upload_id, repeat('A', 64), 2048, 'image/jpeg'
  );
  select * into photo_completion from public.complete_scanner_public_image_upload_v03(
    '31111111-1111-4111-8111-111111111111',
    photo_reservation.upload_id,
    'supabase://scanner-public-feedback-images/' || photo_reservation.object_key
  );
  if photo_completion.status <> 'bound' or photo_completion.feedback_id is not null then
    raise exception 'PHOTO_ONLY_COMPLETION_ASSERTION_FAILED';
  end if;
  if (select count(*) from public.scanner_public_feedback_raw
      where scan_id = '33333333-3333-4333-8333-333333333333') <> 0
    or (select count(*) from public.scanner_public_consent_records
        where permission = 'original-photo' and feedback_id is null
          and scan_id = '33333333-3333-4333-8333-333333333333') <> 1 then
    raise exception 'PHOTO_ONLY_INDEPENDENCE_ASSERTION_FAILED';
  end if;
end $$;

do $$
declare
  reservation record;
  claim record;
  retry_reservation record;
begin
  perform * from public.submit_scanner_public_scan(
    '31111111-1111-4111-8111-111111111111',
    jsonb_build_object(
      'scanId', '3bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'timestamp', '2026-10-28T01:30:30Z',
      'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
      'modelChecksum', '90D06A3C1AAC934188CBA5EEB4B68D51AC64C815351BFE372F2215101DD7209E',
      'occupancyThreshold', 0.99,
      'imageHash', repeat('9', 64)
    ),
    repeat('8A', 32),
    jsonb_build_object('localizationVersion', 'caissa-scanner-board-localizer/4')
  );
  select * into reservation from public.reserve_scanner_public_image_upload_v03(
    '31111111-1111-4111-8111-111111111111',
    '39999999-9999-4999-8999-999999999999',
    '3bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    null,
    'scanner-photo-improvement-review',
    'caissa-scanner-image-review-consent/1',
    'scanner-review-consent-panel',
    'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',
    repeat('9', 64), 1024, 'image/webp', 900, 4, 12000000, 24000000
  );
  select * into claim from public.claim_scanner_public_image_upload(
    '31111111-1111-4111-8111-111111111111',
    reservation.upload_id, repeat('9', 64), 1024, 'image/webp'
  );
  perform public.fail_scanner_public_image_upload(
    '31111111-1111-4111-8111-111111111111', reservation.upload_id, 'NETWORK_INTERRUPTED'
  );
  select * into retry_reservation from public.reserve_scanner_public_image_upload_v03(
    '31111111-1111-4111-8111-111111111111',
    '3aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '3bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    null,
    'scanner-photo-improvement-review',
    'caissa-scanner-image-review-consent/1',
    'scanner-review-consent-panel',
    'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',
    repeat('9', 64), 1024, 'image/webp', 900, 4, 12000000, 24000000
  );
  if retry_reservation.duplicate
    or retry_reservation.upload_id <> reservation.upload_id
    or (select status from public.scanner_public_image_upload_grants
        where upload_id = reservation.upload_id) <> 'reserved'
    or (select count(*) from public.scanner_public_consent_records
        where scan_id = '3bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
          and permission = 'original-photo') <> 1 then
    raise exception 'FAILED_UPLOAD_RETRY_ASSERTION_FAILED';
  end if;
end $$;

do $$
declare
  results_submission record;
  feedback jsonb;
begin
  feedback := jsonb_build_object(
    'feedbackId', '35555555-5555-4555-8555-555555555555',
    'scanId', '33333333-3333-4333-8333-333333333333',
    'feedbackType', 'CONFIRMED_CORRECT',
    'createdAt', '2026-10-28T01:31:00Z',
    'schemaVersion', 'caissa-scanner-public-feedback/1',
    'corpusVersion', 'caissa-scanner-public-feedback-v0.1',
    'sourceTrust', 'public_user',
    'certificationStatus', 'raw-unverified',
    'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
    'imageHash', repeat('A', 64),
    'consent', jsonb_build_object(
      'shareImageForImprovement', false,
      'shareCorrectionForImprovement', true
    ),
    'clientMetadata', jsonb_build_object(
      'localizationVersion', 'caissa-scanner-board-localizer/4'
    )
  );
  begin
    perform public.submit_scanner_public_feedback_v03(
      '32222222-2222-4222-8222-222222222222',feedback,repeat('C',64),null,
      repeat('D',64),'caissa-scanner-results-consent/1','scanner-review-consent-panel');
    raise exception 'CROSS_ACCOUNT_FEEDBACK_ACCEPTED';
  exception when others then
    if sqlerrm <> 'SCAN_OWNER_OR_HASH_INVALID' then raise; end if;
  end;
  begin
    perform public.submit_scanner_public_contribution_v1(s.submitted_by,
      feedback || jsonb_build_object('scanId','aaaaaaaa-1111-4111-8111-111111111111'),
      repeat('C',64), null, repeat('D',64),null,'scanner-review-consent-panel',
      s.snapshot || jsonb_build_object('scanId','aaaaaaaa-1111-4111-8111-111111111111'),
      repeat('F',64),'{"localizationVersion":"caissa-scanner-board-localizer/4"}') from public.scanner_public_scans s
      where s.scan_id='33333333-3333-4333-8333-333333333333';
    raise exception 'NULL_CONSENT_ACCEPTED';
  exception when others then
    if sqlerrm <> 'RESULTS_CONSENT_REQUIRED' then raise; end if;
  end;
  if exists(select from public.scanner_public_scans where scan_id='aaaaaaaa-1111-4111-8111-111111111111')
    then raise exception 'ORPHAN_RESULT'; end if;
  select * into results_submission from public.submit_scanner_public_feedback_v03(
    '31111111-1111-4111-8111-111111111111', feedback, repeat('C', 64), null,
    repeat('D', 64), 'caissa-scanner-results-consent/1', 'scanner-review-consent-panel'
  );
  if not results_submission.accepted or results_submission.duplicate then
    raise exception 'RESULTS_ONLY_SUBMISSION_ASSERTION_FAILED';
  end if;
  begin
    perform public.reserve_scanner_public_image_upload_v04(
      '31111111-1111-4111-8111-111111111111',gen_random_uuid(),gen_random_uuid(),
      '35555555-5555-4555-8555-555555555555','scanner-photo-improvement-review',
      'caissa-scanner-image-review-consent/1','scanner-review-consent-panel',
      'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',repeat('A',64),2048,'image/jpeg',900,4,12000000,24000000);
    raise exception 'RESULTS_ID_REUSED';
  exception when others then
    if sqlerrm <> 'IMAGE_UPLOAD_IMMUTABLE_CONFLICT' then raise; end if;
  end;
  if (select count(*) from public.scanner_public_consent_records
      where permission = 'recognition-results'
        and feedback_id = '35555555-5555-4555-8555-555555555555') <> 1 then
    raise exception 'RESULTS_ONLY_CONSENT_ASSERTION_FAILED';
  end if;
end $$;

do $$
declare
  reservation record;
  claim record;
  completion public.scanner_public_image_upload_grants;
  submission record;
  feedback jsonb;
begin
  perform * from public.submit_scanner_public_scan(
    '32222222-2222-4222-8222-222222222222',
    jsonb_build_object(
      'scanId', '36666666-6666-4666-8666-666666666666',
      'timestamp', '2026-10-28T01:32:00Z',
      'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
      'modelChecksum', '90D06A3C1AAC934188CBA5EEB4B68D51AC64C815351BFE372F2215101DD7209E',
      'occupancyThreshold', 0.99,
      'imageHash', repeat('E', 64)
    ),
    repeat('F', 64),
    jsonb_build_object('localizationVersion', 'caissa-scanner-board-localizer/4')
  );

  select * into reservation from public.reserve_scanner_public_image_upload_v03(
    '32222222-2222-4222-8222-222222222222',
    '37777777-7777-4777-8777-777777777777',
    '36666666-6666-4666-8666-666666666666',
    '38888888-8888-4888-8888-888888888888',
    'scanner-photo-improvement-review',
    'caissa-scanner-image-review-consent/1',
    'scanner-review-consent-panel',
    'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',
    repeat('E', 64), 4096, 'image/png', 900, 4, 12000000, 24000000
  );
  select * into claim from public.claim_scanner_public_image_upload(
    '32222222-2222-4222-8222-222222222222',
    reservation.upload_id, repeat('E', 64), 4096, 'image/png'
  );
  select * into completion from public.complete_scanner_public_image_upload_v03(
    '32222222-2222-4222-8222-222222222222',
    reservation.upload_id,
    'supabase://scanner-public-feedback-images/' || reservation.object_key
  );

  feedback := jsonb_build_object(
    'feedbackId', '38888888-8888-4888-8888-888888888888',
    'scanId', '36666666-6666-4666-8666-666666666666',
    'feedbackType', 'CONFIRMED_CORRECT',
    'createdAt', '2026-10-28T01:33:00Z',
    'schemaVersion', 'caissa-scanner-public-feedback/1',
    'corpusVersion', 'caissa-scanner-public-feedback-v0.1',
    'sourceTrust', 'public_user',
    'certificationStatus', 'raw-unverified',
    'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
    'imageHash', repeat('E', 64),
    'consent', jsonb_build_object(
      'shareImageForImprovement', true,
      'shareCorrectionForImprovement', true
    ),
    'clientMetadata', jsonb_build_object(
      'localizationVersion', 'caissa-scanner-board-localizer/4'
    )
  );
  select * into submission from public.submit_scanner_public_feedback_v03(
    '32222222-2222-4222-8222-222222222222', feedback, repeat('1', 64),
    reservation.upload_id, repeat('2', 64),
    'caissa-scanner-results-consent/1', 'scanner-review-consent-panel'
  );
  if not submission.accepted or submission.duplicate
    or (select status from public.scanner_public_image_upload_grants
        where upload_id = reservation.upload_id) <> 'bound'
    or (select count(*) from public.scanner_public_consent_records
        where scan_id = '36666666-6666-4666-8666-666666666666') <> 2 then
    raise exception 'BOTH_PERMISSIONS_ASSERTION_FAILED';
  end if;

  -- Identical retry is idempotent and does not duplicate consent history.
  select * into submission from public.submit_scanner_public_feedback_v03(
    '32222222-2222-4222-8222-222222222222', feedback, repeat('1', 64),
    reservation.upload_id, repeat('2', 64),
    'caissa-scanner-results-consent/1', 'scanner-review-consent-panel'
  );
  if not submission.accepted or not submission.duplicate
    or (select count(*) from public.scanner_public_consent_records
        where scan_id = '36666666-6666-4666-8666-666666666666') <> 2 then
    raise exception 'RETRY_IDEMPOTENCY_ASSERTION_FAILED';
  end if;
  select * into reservation from public.reserve_scanner_public_image_upload_v04(
    '32222222-2222-4222-8222-222222222222',gen_random_uuid(),
    '36666666-6666-4666-8666-666666666666','38888888-8888-4888-8888-888888888888',
    'scanner-photo-improvement-review','caissa-scanner-image-review-consent/1',
    'scanner-review-consent-panel','I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',
    repeat('E',64),4096,'image/png',900,4,12000000,24000000);
  if not reservation.duplicate or reservation.expires_at is not null
     or reservation.upload_id<>'37777777-7777-4777-8777-777777777777'
     then raise exception 'BOUND_RECEIPT_MISSING'; end if;
end $$;

do $$
begin
  if has_table_privilege('anon', 'public.scanner_public_consent_records', 'select')
    or has_table_privilege('authenticated', 'public.scanner_public_consent_records', 'select')
    or not has_table_privilege('service_role', 'public.scanner_public_consent_records', 'select')
    or has_function_privilege(
      'anon',
      'public.reserve_scanner_public_image_upload_v03(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint)',
      'execute'
    )
    or not has_function_privilege(
      'service_role',
      case when to_regclass('public.scanner_reviewable_certifications') is null
        then 'public.reserve_scanner_public_image_upload_v03(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint)'
        else 'public.reserve_scanner_public_image_upload_v05(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint)' end,
      'execute'
    ) then
    raise exception 'PRIVILEGE_ASSERTION_FAILED';
  end if;

  if exists (
    select 1 from pg_class
    where relname = 'scanner_public_consent_records'
      and (not relrowsecurity or not relforcerowsecurity)
  ) then
    raise exception 'RLS_ASSERTION_FAILED';
  end if;

  begin
    update public.scanner_public_consent_records
      set purpose = 'scanner-recognition-improvement-review'
      where consent_id = (
        select consent_id from public.scanner_public_consent_records
        where permission = 'original-photo' and upload_id = '34444444-4444-4444-8444-444444444444'
      );
    raise exception 'CONSENT_HISTORY_MUTATION_DID_NOT_FAIL';
  exception when others then
    if sqlerrm <> 'SCANNER_CONSENT_IMMUTABLE' then raise; end if;
  end;
end $$;

do $$
declare v_consent_id uuid;
begin
  select consent_id into v_consent_id
    from public.scanner_public_consent_records
    where permission = 'original-photo' and upload_id = '34444444-4444-4444-8444-444444444444';
  update public.scanner_public_consent_records
    set withdrawn_at = now(), withdrawal_source = 'privacy-email-verified'
    where consent_id = v_consent_id;
  if not exists (
    select 1 from public.scanner_public_consent_records
    where consent_id = v_consent_id
      and withdrawn_at is not null
      and withdrawal_source = 'privacy-email-verified'
  ) then
    raise exception 'CONSENT_WITHDRAWAL_ASSERTION_FAILED';
  end if;
end $$;

do $$
declare
  owner_id uuid := '32222222-2222-4222-8222-222222222222';
  other_id uuid := '31111111-1111-4111-8111-111111111111';
  photo_id uuid;
  results_id uuid;
  raw_id uuid := '38888888-8888-4888-8888-888888888888';
begin
  if has_function_privilege('authenticated','public.withdraw_scanner_consent(uuid,uuid,text)','execute')
    or has_function_privilege('anon','public.withdraw_scanner_consent(uuid,uuid,text)','execute')
    or has_table_privilege('authenticated','public.scanner_reviewable_feedback','select')
    or not has_function_privilege('service_role','public.withdraw_scanner_consent(uuid,uuid,text)','execute')
    then raise exception 'WITHDRAWAL_PRIVILEGES'; end if;
  select consent_id into strict photo_id from public.scanner_public_consent_records
    where submitted_by = owner_id and upload_id = '37777777-7777-4777-8777-777777777777';
  select consent_id into strict results_id from public.scanner_public_consent_records
    where submitted_by = owner_id and permission = 'recognition-results' and feedback_id = raw_id;
  if not exists (select 1 from public.scanner_reviewable_feedback where feedback_id = raw_id) then
    raise exception 'BOUND_REVIEW_MISSING'; end if;
  begin
    perform public.withdraw_scanner_consent(other_id,photo_id,'account-request-verified');
    raise exception 'CROSS_ACCOUNT';
  exception when others then
    if sqlerrm <> 'SCANNER_CONSENT_NOT_FOUND' then raise; end if;
  end;
  if public.withdraw_scanner_consent(owner_id,photo_id,'account-request-verified') <> 'PENDING_DELETION_REVIEW'
    then raise exception 'PHOTO_HOLD'; end if;
  if public.withdraw_scanner_consent(owner_id,photo_id,'privacy-email-verified') <> 'PENDING_DELETION_REVIEW'
    then raise exception 'PHOTO_RETRY'; end if;
  if exists (select 1 from public.scanner_reviewable_feedback where feedback_id = raw_id)
    or not exists (select 1 from public.scanner_public_feedback_raw where feedback_id = raw_id)
    or not exists (select 1 from public.scanner_public_image_upload_grants where feedback_id = raw_id
      and status = 'revoked' and storage_reference is null)
    or exists (select 1 from public.scanner_public_consent_records where consent_id = results_id and withdrawn_at is not null)
    then raise exception 'WITHDRAWAL_HOLD'; end if;
  begin
    perform public.record_scanner_feedback_review_event(raw_id,other_id,'CASE_OPENED');
    raise exception 'WITHDRAWN_REVIEW_ACCEPTED';
  exception when others then
    if sqlerrm<>'SCANNER_REVIEW_HELD' then raise; end if;
  end;
  if has_table_privilege('service_role','public.scanner_public_feedback_raw','select,insert')
     or has_table_privilege('service_role','public.scanner_public_consent_records','insert,update,delete')
     or has_table_privilege('service_role','public.scanner_public_image_upload_grants','insert,update,delete')
     then raise exception 'DIRECT_ACCESS'; end if;
  if public.withdraw_scanner_consent(owner_id,results_id,'account-request-verified') <> 'HOLD_RESULTS'
    then raise exception 'RESULTS_HOLD'; end if;
end $$;

create function pg_temp.reserve_probe(who uuid, upload uuid, scan uuid, feedback uuid,
  active_limit integer, user_limit bigint, project_limit bigint)
returns void language plpgsql as $$
begin
  perform public.reserve_scanner_public_image_upload_v04(
    who, upload, scan, feedback, 'scanner-photo-improvement-review',
    'caissa-scanner-image-review-consent/1','scanner-review-consent-panel',
    'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW',repeat('C',64),100,'image/jpeg',
    900,active_limit,user_limit,project_limit);
end $$;

do $$
declare
  who uuid := gen_random_uuid();
  first_id uuid := gen_random_uuid();
  scan uuid := gen_random_uuid();
  feedback uuid := gen_random_uuid();
  ref text;
  consent uuid;
  binding uuid;
  summary jsonb;
  submission record;
begin
  insert into public.users(id, clerk_id) values(who,'scanner_quota_rehearsal');
  insert into public.caissa_account_states(user_id,state) values(who,'DELETION_PENDING');
  begin
    perform pg_temp.reserve_probe(who,first_id,scan,null,1,200,1000000);
    raise exception 'REQUIRED_WRITE_BARRIER';
  exception when sqlstate '55000' then
    if sqlerrm <> 'CAISSA_ACCOUNT_WRITE_BLOCKED' then raise; end if;
  end;
  delete from public.caissa_account_states where user_id=who;
  perform pg_temp.reserve_probe(who,first_id,scan,feedback,1,200,1000000);
  insert into public.identity_bindings(user_id,environment,external_subject,status,proof_method,activated_at)
    select who,'legacy_development',clerk_id,'ACTIVE','LEGACY_BACKFILL',clock_timestamp()
    from public.users where id=who returning id into binding;
  summary := public.caissa_account_control_summary(who,binding);
  if (summary#>>'{capabilities,accountDeletion}')::boolean is distinct from false
     or (summary->>'manualReviewRequired')::boolean is distinct from true
     or (summary#>>'{counts,scannerPublicEvidence}')::integer is distinct from 2
     or public.caissa_account_storage_reference_count(who) <> 0 then
    raise exception 'RESERVATION_SUMMARY_MISMATCH';
  end if;
  select 'supabase://scanner-public-feedback-images/' || object_key into ref
    from public.claim_scanner_public_image_upload(who,first_id,repeat('C',64),100,'image/jpeg');
  if public.caissa_account_scanner_public_evidence_count(who) < 2
     or public.caissa_account_storage_reference_count(who) <> 1 then
    raise exception 'MISSING_ERASURE_HOLD';
  end if;
  -- The worker can disappear after Storage accepted the bytes.
  update public.scanner_public_image_upload_grants
    set created_at=now()-interval '18 minutes', expires_at=now()-interval '1 minute'
    where upload_id=first_id;
  begin
    perform pg_temp.reserve_probe(who,gen_random_uuid(),gen_random_uuid(),null,2,100,1000000);
    raise exception 'EXPIRED_CLAIM_RELEASED_BYTES';
  exception when others then if sqlerrm <> 'IMAGE_USER_BYTES_QUOTA_EXCEEDED' then raise; end if; end;
  perform public.withdraw_scanner_consent(who,
    (select consent_id from public.scanner_public_consent_records where upload_id=first_id),
    'account-request-verified');
  begin
    perform pg_temp.reserve_probe(who,gen_random_uuid(),gen_random_uuid(),null,2,100,1000000);
    raise exception 'UNCONFIRMED_WITHDRAWAL_RELEASED_BYTES';
  exception when others then if sqlerrm <> 'IMAGE_USER_BYTES_QUOTA_EXCEEDED' then raise; end if; end;
  update public.scanner_public_image_upload_grants set storage_deleted_at=now() where upload_id=first_id;
  first_id:=gen_random_uuid();
  scan:=gen_random_uuid();
  feedback:=gen_random_uuid();
  perform pg_temp.reserve_probe(who,first_id,scan,feedback,1,200,1000000);
  select 'supabase://scanner-public-feedback-images/' || object_key into ref
    from public.claim_scanner_public_image_upload(who,first_id,repeat('C',64),100,'image/jpeg');
  perform public.complete_scanner_public_image_upload_v03(who,first_id,ref);
  update public.scanner_public_image_upload_grants set created_at=now()-interval '18 minutes', expires_at=now()-interval '1 minute'
    where upload_id=first_id;
  perform pg_temp.reserve_probe(who,gen_random_uuid(),gen_random_uuid(),null,1,200,1000000);
  begin
    perform pg_temp.reserve_probe(who,first_id,scan,feedback,1,200,1000000);
    raise exception 'RENEWED_ABOVE_LIMIT';
  exception when others then if sqlerrm <> 'IMAGE_USER_COUNT_QUOTA_EXCEEDED' then raise; end if; end;
  select consent_id into consent from public.scanner_public_consent_records where upload_id=first_id;
  perform public.withdraw_scanner_consent(who,consent,'account-request-verified');
  begin
    perform pg_temp.reserve_probe(who,gen_random_uuid(),gen_random_uuid(),null,3,200,1000000);
    raise exception 'WITHDRAWAL_RELEASED_BYTES';
  exception when others then if sqlerrm <> 'IMAGE_USER_BYTES_QUOTA_EXCEEDED' then raise; end if; end;
  update public.scanner_public_image_upload_grants set storage_deleted_at=now() where upload_id=first_id;
  perform pg_temp.reserve_probe(who,gen_random_uuid(),gen_random_uuid(),null,3,200,1000000);
  if not exists (select 1 from generate_series(0,2,2) page_offset, lateral public.export_caissa_scanner_public_data_page(
      who,binding,'scannerImageGrants',page_offset,2,clock_timestamp()) e
      where e.data->>'status'='revoked' and not (e.data ?| array['object_key','storage_reference','submitted_by']))
    or not exists (select 1 from generate_series(0,2,2) page_offset, lateral public.export_caissa_scanner_public_data_page(
      who,binding,'scannerConsentRecords',page_offset,2,clock_timestamp()) e
      where e.data->>'withdrawn_at' is not null) then raise exception 'MISSING_PRIVATE_EXPORT'; end if;
  select * into submission from public.submit_scanner_public_feedback_v03(
    who,
    jsonb_build_object(
      'feedbackId', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'feedbackType', 'SCAN_FAILURE',
      'createdAt', '2026-10-26T12:00:00Z',
      'schemaVersion', 'caissa-scanner-public-scan-failure/1',
      'corpusVersion', 'caissa-scanner-public-feedback-v0.1',
      'sourceTrust', 'public_user',
      'certificationStatus', 'raw-unverified',
      'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
      'imageHash', repeat('A', 64),
      'localizationValid', false,
      'consent', jsonb_build_object(
        'shareImageForImprovement', false,
        'shareCorrectionForImprovement', true
      ),
      'clientMetadata', jsonb_build_object(
        'localizationVersion', 'caissa-scanner-board-localizer/4'
      )
    ),
    repeat('0A', 32),
    null,
    repeat('0B', 32), 'caissa-scanner-results-consent/1','scanner-review-consent-panel'
  );
  if not submission.accepted then raise exception 'SCAN_FAILURE_LOST'; end if;
  select consent_id into strict consent from public.scanner_public_consent_records
    where feedback_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' and scan_id is null and submitted_by=who;
  perform public.withdraw_scanner_consent(who,consent,'account-request-verified');
  if exists(select 1 from public.scanner_reviewable_feedback
    where feedback_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') then raise exception 'FAILURE_HOLD_MISSING'; end if;
  -- Distinct failure IDs cannot share one withdrawal binding, even when the
  -- legacy RPC persists a null scan_id. Only an exact retry is idempotent.
  scan:=gen_random_uuid();
  for attempt in 1..3 loop
    if attempt <> 2 then feedback:=gen_random_uuid(); end if;
    begin
      select * into submission from public.submit_scanner_public_feedback_v03(
        who,
        jsonb_build_object(
          'feedbackId', feedback, 'scanId', scan,
          'feedbackType', 'SCAN_FAILURE',
          'createdAt', '2026-10-26T12:00:00Z',
          'schemaVersion', 'caissa-scanner-public-scan-failure/1',
          'corpusVersion', 'caissa-scanner-public-feedback-v0.1',
          'sourceTrust', 'public_user',
          'certificationStatus', 'raw-unverified',
          'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
          'imageHash', repeat('A', 64),
          'localizationValid', false,
          'consent', jsonb_build_object(
            'shareImageForImprovement', false,
            'shareCorrectionForImprovement', true
          ),
          'clientMetadata', jsonb_build_object(
            'localizationVersion', 'caissa-scanner-board-localizer/4'
          )
        ),
        upper(md5(feedback::text) || md5(feedback::text)),
        null,
        upper(md5(feedback::text) || md5(feedback::text)), 'caissa-scanner-results-consent/1','scanner-review-consent-panel'
      );
      if attempt=3 then raise exception 'UNBOUND_FAILURE_ACCEPTED'; end if;
      if attempt=2 and not submission.duplicate then raise exception 'EXACT_RETRY_LOST'; end if;
      select consent_id into strict consent from public.scanner_public_consent_records c
        where c.feedback_id=feedback and c.scan_id=scan and c.submitted_by=who;
    exception when others then
      if attempt<>3 or sqlerrm<>'RESULTS_CONSENT_BINDING_CONFLICT' then raise; end if;
      if exists(select 1 from public.scanner_public_feedback_raw f where f.feedback_id=feedback)
        then raise exception 'UNBOUND_FAILURE_PERSISTED'; end if;
    end;
  end loop;
  perform public.withdraw_scanner_consent(who,consent,'account-request-verified');
  if exists(select 1 from public.scanner_reviewable_feedback f
    join public.scanner_public_consent_records c on c.feedback_id=f.feedback_id
    where c.consent_id=consent) then raise exception 'REUSED_SCAN_WITHDRAWAL_FAILED'; end if;
  -- The original scan-failure RPC persists a null scan_id even with a photo.
  first_id:=gen_random_uuid();
  scan:=gen_random_uuid();
  feedback:=gen_random_uuid();
  perform pg_temp.reserve_probe(who,first_id,scan,feedback,10,1000,1000000);
  select 'supabase://scanner-public-feedback-images/' || object_key into ref
    from public.claim_scanner_public_image_upload(who,first_id,repeat('C',64),100,'image/jpeg');
  perform public.complete_scanner_public_image_upload_v03(who,first_id,ref);
  select * into submission from public.submit_scanner_public_feedback_v03(
    who,
    jsonb_build_object(
      'feedbackId', feedback, 'scanId',scan,
      'feedbackType', 'SCAN_FAILURE',
      'createdAt', '2026-10-26T12:00:00Z',
      'schemaVersion', 'caissa-scanner-public-scan-failure/1',
      'corpusVersion', 'caissa-scanner-public-feedback-v0.1',
      'sourceTrust', 'public_user',
      'certificationStatus', 'raw-unverified',
      'modelVersion', 'caissa-piece-classifier-v0.5-occupancy-recovery',
      'imageHash', repeat('C', 64),
      'localizationValid', false,
      'consent', jsonb_build_object(
        'shareImageForImprovement', true,
        'shareCorrectionForImprovement', true
      ),
      'clientMetadata', jsonb_build_object(
        'localizationVersion', 'caissa-scanner-board-localizer/4'
      )
    ),
    repeat('0C', 32),
    first_id,
    repeat('0D', 32), 'caissa-scanner-results-consent/1','scanner-review-consent-panel'
  );
  if not submission.accepted or not exists(select 1 from public.scanner_reviewable_feedback f
    where f.feedback_id=feedback and f.scan_id is null and f.submitted_by=who)
    then raise exception 'CONSENTED_PHOTO_FAILURE_NOT_REVIEWABLE'; end if;
  select consent_id into strict consent from public.scanner_public_consent_records
    where upload_id=first_id and submitted_by=who;
  perform public.withdraw_scanner_consent(who,consent,'account-request-verified');
  if exists(select 1 from public.scanner_reviewable_feedback f where f.feedback_id=feedback)
    then raise exception 'WITHDRAWN_FAILURE_STILL_REVIEWABLE'; end if;
end $$;

rollback;

\echo 'Scanner Privacy Consent v1 PostgreSQL rehearsal passed and rolled back.'

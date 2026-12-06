-- SMOKETEST. Paste into the Supabase SQL editor after apply and verify pass.
-- Version: 20261205120000_vcp_validity_record
-- Run the whole file once. THE EXPECTED RESULT IS AN ERROR whose message
-- starts with SMOKE TEST PASSED. That error is deliberate: the last block
-- always raises it, and the raise is what undoes every row this script wrote,
-- including the stuck-session sweep that vcp_create_session performs, so no
-- cleanup delete is needed. Nothing is ever committed.
-- A message starting with SMOKE TEST FAILED lists the failing checks with the
-- expected and observed values. Any other error means the script stopped
-- before the readout, for example in the setup call; nothing was kept then
-- either.
-- Afterwards, running ROLLBACK on its own in the same tab is harmless.
-- The Supabase CLI is never used.
--
-- Every call in block 1 runs as anon, so it proves the EXECUTE grants and
-- the table checks, not postgres privileges. Block 2 reads the rows back as
-- the session role. Each check records expected, observed and PASS or FAIL,
-- and block 3 puts them all in the one error message.
--
-- EXPECTED RESULT (an error; its message lists every check as PASS):
--   c01  uuid, a calibration attached with the three new keys
--   c02  uuid, a calibration attached without them (as the app did before)
--   c03  uuid, quality upsert 1 with distance_requested_mm only
--   c04  uuid, quality upsert 2 with the five new keys
--   c05  uuid, quality upsert 3 without them (not_sure_count only)
--   c06  23514 test_quality_slow_answer_count_chk, slow_answer_count -1
--   c07  23514 calibrations_card_match_attempt_count_chk, cardMatchAttemptCount 0
--   r1   attempts=3 disagreement=1.4 ruler=100, from c01
--   r2   attempts=null disagreement=null ruler=null, from c02
--   r3   the five values from c04 survived c05, and c05 set not_sure_count
--   r4   1, one quality row for the session and eye both
--   message starts with SMOKE TEST PASSED, then c01 to c07 and r1 to r4

BEGIN;

do $smoke$
declare
  v_session_id uuid;
  v_id uuid;
  v_key text;
  v_calibration jsonb := jsonb_build_object(
    'cssPxPerMm', 4.176,
    'cardWidthCssPx', 357.5,
    'devicePixelRatio', 1.5,
    'viewportWidthCssPx', 1280,
    'viewportHeightCssPx', 585,
    'screenWidthCssPx', 1280,
    'screenHeightCssPx', 720,
    'userAgent', 'smoketest-validity',
    'createdAtIso', '2026-12-05T12:00:00Z',
    'method', 'card-id1',
    'verifications', jsonb_build_array()
  );
begin
  foreach v_key in array array['c01', 'c02', 'c03', 'c04', 'c05', 'c06', 'c07'] loop
    perform set_config('vcp.smoke.validity.' || v_key, 'FAIL', false);
    perform set_config('vcp.smoke.validity.' || v_key || '_obs', 'not run', false);
  end loop;
  perform set_config('vcp.smoke.validity.session_id', '', false);
  perform set_config('vcp.smoke.validity.calibration_with_keys', '', false);
  perform set_config('vcp.smoke.validity.calibration_without_keys', '', false);

  -- Prove EXECUTE grants, not postgres privileges.
  SET LOCAL ROLE anon;

  -- Setup, outside any exception block: if it fails the whole script stops.
  v_session_id := public.vcp_create_session(3000, 'smoketest-validity');
  perform set_config('vcp.smoke.validity.session_id', v_session_id::text, false);

  -- c01. A calibration with the three new keys.
  begin
    v_id := public.vcp_attach_calibration(
      v_session_id,
      v_calibration || jsonb_build_object(
        'cardMatchAttemptCount', 3,
        'cardMatchDisagreementPercent', 1.4,
        'rulerBarMeasuredMm', 100
      )
    );
    perform set_config('vcp.smoke.validity.calibration_with_keys', v_id::text, false);
    perform set_config('vcp.smoke.validity.c01_obs', 'uuid', false);
    perform set_config('vcp.smoke.validity.c01', 'PASS', false);
  exception when others then
    perform set_config('vcp.smoke.validity.c01_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c02. A calibration without them, as the app sent before this migration.
  begin
    v_id := public.vcp_attach_calibration(v_session_id, v_calibration);
    perform set_config('vcp.smoke.validity.calibration_without_keys', v_id::text, false);
    perform set_config('vcp.smoke.validity.c02_obs', 'uuid', false);
    perform set_config('vcp.smoke.validity.c02', 'PASS', false);
  exception when others then
    perform set_config('vcp.smoke.validity.c02_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c03. First quality upsert: distance_requested_mm only, which the first insert requires.
  begin
    v_id := public.vcp_upsert_test_quality(
      v_session_id, 'both', jsonb_build_object('distance_requested_mm', 3000)
    );
    perform set_config('vcp.smoke.validity.c03_obs', 'uuid', false);
    perform set_config('vcp.smoke.validity.c03', 'PASS', false);
  exception when others then
    perform set_config('vcp.smoke.validity.c03_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c04. Second upsert with the five new keys.
  begin
    v_id := public.vcp_upsert_test_quality(
      v_session_id,
      'both',
      jsonb_build_object(
        'borderline_pass_count', 2,
        'slow_answer_count', 1,
        'slow_answer_threshold_ms', 10000,
        'median_latency_ms', 5600,
        'stop_reason', 'back_to_start'
      )
    );
    perform set_config('vcp.smoke.validity.c04_obs', 'uuid', false);
    perform set_config('vcp.smoke.validity.c04', 'PASS', false);
  exception when others then
    perform set_config('vcp.smoke.validity.c04_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c05. Third upsert without them: the five stored values must stay.
  begin
    v_id := public.vcp_upsert_test_quality(
      v_session_id, 'both', jsonb_build_object('not_sure_count', 2)
    );
    perform set_config('vcp.smoke.validity.c05_obs', 'uuid', false);
    perform set_config('vcp.smoke.validity.c05', 'PASS', false);
  exception when others then
    perform set_config('vcp.smoke.validity.c05_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c06. A negative slow answer count fails the new check.
  begin
    v_id := public.vcp_upsert_test_quality(
      v_session_id, 'both', jsonb_build_object('slow_answer_count', -1)
    );
    perform set_config('vcp.smoke.validity.c06_obs', 'succeeded', false);
  exception
    when SQLSTATE '23514' then
      perform set_config('vcp.smoke.validity.c06_obs', SQLSTATE || ':' || SQLERRM, false);
      if position('test_quality_slow_answer_count_chk' in SQLERRM) > 0 then
        perform set_config('vcp.smoke.validity.c06', 'PASS', false);
      end if;
    when others then
      perform set_config('vcp.smoke.validity.c06_obs', SQLSTATE || ':' || SQLERRM, false);
  end;

  -- c07. An attempt count of 0 fails the new check.
  begin
    v_id := public.vcp_attach_calibration(
      v_session_id, v_calibration || jsonb_build_object('cardMatchAttemptCount', 0)
    );
    perform set_config('vcp.smoke.validity.c07_obs', 'succeeded', false);
  exception
    when SQLSTATE '23514' then
      perform set_config('vcp.smoke.validity.c07_obs', SQLSTATE || ':' || SQLERRM, false);
      if position('calibrations_card_match_attempt_count_chk' in SQLERRM) > 0 then
        perform set_config('vcp.smoke.validity.c07', 'PASS', false);
      end if;
    when others then
      perform set_config('vcp.smoke.validity.c07_obs', SQLSTATE || ':' || SQLERRM, false);
  end;
end
$smoke$;

-- anon has no SELECT on any vcp table, so the read back runs as the session
-- role. RESET ROLE also clears SET LOCAL ROLE anon.
RESET ROLE;

do $readback$
declare
  v_session_id uuid := nullif(current_setting('vcp.smoke.validity.session_id', true), '')::uuid;
  v_with uuid := nullif(current_setting('vcp.smoke.validity.calibration_with_keys', true), '')::uuid;
  v_without uuid := nullif(current_setting('vcp.smoke.validity.calibration_without_keys', true), '')::uuid;
  v_text text;
begin
  foreach v_text in array array['r1', 'r2', 'r3', 'r4'] loop
    perform set_config('vcp.smoke.validity.' || v_text, 'FAIL', false);
    perform set_config('vcp.smoke.validity.' || v_text || '_obs', 'not run', false);
  end loop;

  -- r1. The calibration attached with the three keys.
  select 'attempts=' || coalesce(c.card_match_attempt_count::text, 'null')
    || ' disagreement=' || coalesce(c.card_match_disagreement_percent::text, 'null')
    || ' ruler=' || coalesce(c.ruler_bar_measured_mm::text, 'null')
  into v_text
  from vcp.calibrations c
  where c.id = v_with;
  perform set_config('vcp.smoke.validity.r1_obs', coalesce(v_text, 'null'), false);
  if v_text = 'attempts=3 disagreement=1.4 ruler=100' then
    perform set_config('vcp.smoke.validity.r1', 'PASS', false);
  end if;

  -- r2. The calibration attached without them.
  select 'attempts=' || coalesce(c.card_match_attempt_count::text, 'null')
    || ' disagreement=' || coalesce(c.card_match_disagreement_percent::text, 'null')
    || ' ruler=' || coalesce(c.ruler_bar_measured_mm::text, 'null')
  into v_text
  from vcp.calibrations c
  where c.id = v_without;
  perform set_config('vcp.smoke.validity.r2_obs', coalesce(v_text, 'null'), false);
  if v_text = 'attempts=null disagreement=null ruler=null' then
    perform set_config('vcp.smoke.validity.r2', 'PASS', false);
  end if;

  -- r3. The five values from c04 after c05, and the value c05 set.
  select 'borderline=' || coalesce(t.borderline_pass_count::text, 'null')
    || ' slow=' || coalesce(t.slow_answer_count::text, 'null')
    || ' threshold=' || coalesce(t.slow_answer_threshold_ms::text, 'null')
    || ' median=' || coalesce(t.median_latency_ms::text, 'null')
    || ' stop=' || coalesce(t.stop_reason, 'null')
    || ' not_sure=' || t.not_sure_count::text
    || ' distance=' || t.distance_requested_mm::text
  into v_text
  from vcp.test_quality t
  where t.session_id = v_session_id and t.eye = 'both';
  perform set_config('vcp.smoke.validity.r3_obs', coalesce(v_text, 'null'), false);
  if v_text = 'borderline=2 slow=1 threshold=10000 median=5600 stop=back_to_start not_sure=2 distance=3000' then
    perform set_config('vcp.smoke.validity.r3', 'PASS', false);
  end if;

  -- r4. One quality row only.
  select count(*)::text into v_text from vcp.test_quality t where t.session_id = v_session_id;
  perform set_config('vcp.smoke.validity.r4_obs', coalesce(v_text, 'null'), false);
  if v_text = '1' then
    perform set_config('vcp.smoke.validity.r4', 'PASS', false);
  end if;
end
$readback$;

-- Block 3. Readout, inside the transaction, as one error message. The raise
-- at the end always fires, pass or fail, and rolls the whole transaction back.
do $readout$
declare
  v_keys text[] := array['c01', 'c02', 'c03', 'c04', 'c05', 'c06', 'c07', 'r1', 'r2', 'r3', 'r4'];
  v_expected text[] := array[
    'uuid',
    'uuid',
    'uuid',
    'uuid',
    'uuid',
    '23514 test_quality_slow_answer_count_chk',
    '23514 calibrations_card_match_attempt_count_chk',
    'attempts=3 disagreement=1.4 ruler=100',
    'attempts=null disagreement=null ruler=null',
    'borderline=2 slow=1 threshold=10000 median=5600 stop=back_to_start not_sure=2 distance=3000',
    '1'
  ];
  v_result text;
  v_observed text;
  v_failed text[] := array[]::text[];
  v_lines text := '';
  v_i integer;
begin
  for v_i in 1 .. pg_catalog.array_length(v_keys, 1) loop
    v_result := coalesce(current_setting('vcp.smoke.validity.' || v_keys[v_i], true), 'FAIL');
    v_observed := coalesce(current_setting('vcp.smoke.validity.' || v_keys[v_i] || '_obs', true), 'not run');
    if v_result <> 'PASS' then
      v_result := 'FAIL';
      v_failed := v_failed || v_keys[v_i];
    end if;
    v_lines := v_lines || pg_catalog.chr(10) || v_keys[v_i] || ' ' || v_result
      || ' observed=' || v_observed;
    if v_result = 'FAIL' then
      v_lines := v_lines || ' expected=' || v_expected[v_i];
    end if;
  end loop;

  if pg_catalog.cardinality(v_failed) = 0 then
    raise exception '%', 'SMOKE TEST PASSED' || v_lines;
  end if;
  raise exception '%', 'SMOKE TEST FAILED: ' || pg_catalog.array_to_string(v_failed, ', ') || v_lines;
end
$readout$;

-- SMOKETEST. Paste into the Supabase SQL editor after apply and verify pass.
-- Version: 20261221120000_vcp_results_export
-- Run the whole file once. THE EXPECTED RESULT IS AN ERROR whose message
-- starts with SMOKETEST PASS. That error is deliberate: the one block always
-- raises it, and the raise is what undoes every row this script wrote (the
-- test staff_access row, the test session and its quality row, and the
-- stuck session sweep that vcp_create_session performs), so no cleanup
-- delete is needed. Nothing is ever committed.
-- If a real staff code hash is already stored, this script overwrites it
-- inside the transaction and the final raise restores it untouched.
-- A message starting with SMOKETEST FAIL names the first failing check, then
-- lists every check with expected and observed values. Any other error means
-- the script stopped in setup; nothing was kept then either.
-- Afterwards, running ROLLBACK on its own in the same tab is harmless.
-- The Supabase CLI is never used.
--
-- The staff code used here is a test code built inside this file. It is not
-- a real code. Its hash is written as postgres, then every export call runs
-- as anon, so the calls prove the EXECUTE grants, not postgres privileges.
--
-- EXPECTED RESULT (an error; its message lists every check as PASS):
--   c1  right code: vcp_export_tests returns a jsonb array
--   c2  the same code in lower case with dashes: an array of the same length
--   c3  wrong code: 42501 not allowed
--   c4  null code and empty code: 42501 not allowed, both
--   c5  a 19 character code whose own hash is stored: 42501 not allowed
--   c6  every tests element has test_ref of length 8, none has a key id or
--       session_id, the test session is present, and the full session id
--       appears nowhere in the output
--   c7  vcp_export_answers with a wrong code: 42501 not allowed
--   c8  vcp_export_answers with the right code returns a jsonb array
--   message starts with SMOKETEST PASS, then the counts, then c1 to c8

BEGIN;

do $smoke$
declare
  v_code text := 'SMOKE' || pg_catalog.repeat('TEST', 5);
  v_code_dashed text := 'smoke-' || pg_catalog.repeat('test-', 5);
  v_wrong text := 'SMOKE' || pg_catalog.repeat('WRONG', 4);
  v_short text := pg_catalog.repeat('S', 19);
  v_session_id uuid;
  v_tests jsonb;
  v_retry jsonb;
  v_answers jsonb;
  v_obs text;
  v_obs2 text;
  v_bad bigint;
  v_own bigint;
  v_total bigint;
  v_first_fail text;
  v_lines text := '';
begin
  -- Setup c5, as postgres: store the hash of a 19 character code.
  insert into vcp.staff_access (id, code_sha256, updated_at)
  values (1, pg_catalog.sha256(pg_catalog.convert_to(v_short, 'UTF8')), pg_catalog.now())
  on conflict (id) do update
    set code_sha256 = excluded.code_sha256,
        updated_at = excluded.updated_at;

  set local role anon;

  -- c5. The short code is refused even though its own hash is stored.
  begin
    v_retry := public.vcp_export_tests(v_short);
    v_obs := 'returned without error';
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = '42501 not allowed' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c5 PASS observed=' || v_obs;
  else
    v_first_fail := coalesce(v_first_fail, 'c5');
    v_lines := v_lines || pg_catalog.chr(10) || 'c5 FAIL observed=' || v_obs
      || ' expected=42501 not allowed';
  end if;

  -- Setup for c1 to c8, as postgres: store the hash of the 25 character test code.
  reset role;
  insert into vcp.staff_access (id, code_sha256, updated_at)
  values (1, pg_catalog.sha256(pg_catalog.convert_to(v_code, 'UTF8')), pg_catalog.now())
  on conflict (id) do update
    set code_sha256 = excluded.code_sha256,
        updated_at = excluded.updated_at;

  set local role anon;

  -- Setup, outside any exception block: one session with one quality row,
  -- so c6 has a row to inspect. If this fails the whole script stops.
  v_session_id := public.vcp_create_session(3000, 'smoketest-export');
  perform public.vcp_upsert_test_quality(
    v_session_id, 'both', pg_catalog.jsonb_build_object('distance_requested_mm', 3000)
  );

  -- c1. The right code returns a jsonb array.
  begin
    v_tests := public.vcp_export_tests(v_code);
    v_obs := 'type=' || coalesce(pg_catalog.jsonb_typeof(v_tests), 'null');
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = 'type=array' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c1 PASS observed=' || v_obs
      || ' length=' || pg_catalog.jsonb_array_length(v_tests)::text;
  else
    v_first_fail := coalesce(v_first_fail, 'c1');
    v_lines := v_lines || pg_catalog.chr(10) || 'c1 FAIL observed=' || v_obs
      || ' expected=type=array';
  end if;

  -- c2. Lower case with dashes normalises to the same code.
  begin
    v_retry := public.vcp_export_tests(v_code_dashed);
    v_obs := 'type=' || coalesce(pg_catalog.jsonb_typeof(v_retry), 'null')
      || ' same_length=' || (
        pg_catalog.jsonb_typeof(v_tests) = 'array'
        and pg_catalog.jsonb_typeof(v_retry) = 'array'
        and pg_catalog.jsonb_array_length(v_retry) = pg_catalog.jsonb_array_length(v_tests)
      )::text;
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = 'type=array same_length=true' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c2 PASS observed=' || v_obs;
  else
    v_first_fail := coalesce(v_first_fail, 'c2');
    v_lines := v_lines || pg_catalog.chr(10) || 'c2 FAIL observed=' || coalesce(v_obs, 'null')
      || ' expected=type=array same_length=true';
  end if;

  -- c3. A wrong code is refused.
  begin
    v_retry := public.vcp_export_tests(v_wrong);
    v_obs := 'returned without error';
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = '42501 not allowed' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c3 PASS observed=' || v_obs;
  else
    v_first_fail := coalesce(v_first_fail, 'c3');
    v_lines := v_lines || pg_catalog.chr(10) || 'c3 FAIL observed=' || v_obs
      || ' expected=42501 not allowed';
  end if;

  -- c4. A null code and an empty code are refused.
  begin
    v_retry := public.vcp_export_tests(null);
    v_obs := 'returned without error';
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  begin
    v_retry := public.vcp_export_tests('');
    v_obs2 := 'returned without error';
  exception when others then
    v_obs2 := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = '42501 not allowed' and v_obs2 = '42501 not allowed' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c4 PASS observed=null:' || v_obs
      || ' empty:' || v_obs2;
  else
    v_first_fail := coalesce(v_first_fail, 'c4');
    v_lines := v_lines || pg_catalog.chr(10) || 'c4 FAIL observed=null:' || v_obs
      || ' empty:' || v_obs2 || ' expected=42501 not allowed for both';
  end if;

  -- c6. Shape of every tests element, and no full session id anywhere.
  if pg_catalog.jsonb_typeof(v_tests) = 'array' then
    select
      pg_catalog.count(*),
      pg_catalog.count(*) filter (
        where pg_catalog.jsonb_typeof(x.e) <> 'object'
          or not (x.e ? 'test_ref')
          or pg_catalog.jsonb_typeof(x.e -> 'test_ref') <> 'string'
          or pg_catalog.length(x.e ->> 'test_ref') <> 8
          or (x.e ? 'id')
          or (x.e ? 'session_id')
      ),
      pg_catalog.count(*) filter (
        where (x.e ->> 'test_ref') = pg_catalog.substr(v_session_id::text, 1, 8)
      )
    into v_total, v_bad, v_own
    from pg_catalog.jsonb_array_elements(v_tests) as x(e);
    v_obs := 'elements=' || v_total::text
      || ' bad=' || v_bad::text
      || ' test_session_rows=' || v_own::text
      || ' full_id_found=' || (pg_catalog.strpos(v_tests::text, v_session_id::text) > 0)::text;
  else
    v_obs := 'no array from c1';
    v_own := 0;
  end if;
  if v_obs like 'elements=%'
    and v_total >= 1
    and v_bad = 0
    and v_own = 1
    and pg_catalog.strpos(v_tests::text, v_session_id::text) = 0
  then
    v_lines := v_lines || pg_catalog.chr(10) || 'c6 PASS observed=' || v_obs;
  else
    v_first_fail := coalesce(v_first_fail, 'c6');
    v_lines := v_lines || pg_catalog.chr(10) || 'c6 FAIL observed=' || v_obs
      || ' expected=bad=0 test_session_rows=1 full_id_found=false';
  end if;

  -- c7. vcp_export_answers refuses a wrong code.
  begin
    v_retry := public.vcp_export_answers(v_wrong);
    v_obs := 'returned without error';
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = '42501 not allowed' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c7 PASS observed=' || v_obs;
  else
    v_first_fail := coalesce(v_first_fail, 'c7');
    v_lines := v_lines || pg_catalog.chr(10) || 'c7 FAIL observed=' || v_obs
      || ' expected=42501 not allowed';
  end if;

  -- c8. vcp_export_answers with the right code returns a jsonb array.
  begin
    v_answers := public.vcp_export_answers(v_code);
    v_obs := 'type=' || coalesce(pg_catalog.jsonb_typeof(v_answers), 'null');
  exception when others then
    v_obs := SQLSTATE || ' ' || SQLERRM;
  end;
  if v_obs = 'type=array' then
    v_lines := v_lines || pg_catalog.chr(10) || 'c8 PASS observed=' || v_obs
      || ' length=' || pg_catalog.jsonb_array_length(v_answers)::text;
  else
    v_first_fail := coalesce(v_first_fail, 'c8');
    v_lines := v_lines || pg_catalog.chr(10) || 'c8 FAIL observed=' || v_obs
      || ' expected=type=array';
  end if;

  -- Readout. Always raises, pass or fail, and so rolls everything back.
  if v_first_fail is null then
    raise exception '%', 'SMOKETEST PASS checks=8 of 8'
      || ' tests_rows=' || pg_catalog.jsonb_array_length(v_tests)::text
      || ' answers_rows=' || pg_catalog.jsonb_array_length(v_answers)::text
      || v_lines;
  end if;
  raise exception '%', 'SMOKETEST FAIL: first failing check ' || v_first_fail || v_lines;
end
$smoke$;

-- VERIFY. Read only. Paste into the Supabase SQL editor after the apply copy.
-- Version: 20261205120000_vcp_validity_record
-- Checks the tracking row, the eight new columns (type, nullable, no default,
-- comment), the seven new checks (definition, validated), the hash of both
-- replaced function bodies against the migration file, that each body holds
-- its new keys, both signatures, security definer, empty search_path, owner
-- postgres, the grants (privilege functions and the raw ACL, never a
-- convenience view), and the row counts with every existing row still null in
-- the new columns. Behaviour is exercised by the smoketest file.
-- Expected body hashes computed from the migration file, carriage returns
-- removed:
--   vcp_upsert_test_quality  2e7930ed41fa447c685a74be928f8145
--   vcp_attach_calibration   19afbe4316ecdc5e3ce5b1ccfe5dd86a
-- Compare the two row counts printed here with the preflight output: they
-- must be equal.
-- One final result set: check, expected, observed, result, plus a verdict
-- row. The Supabase CLI is never used. No BEGIN/COMMIT.
-- The probe below only SELECTs. A missing relation leaves the GUC at
-- absent, and the check that needed it FAILs.
-- Run straight after apply, before any test runs: the existing_rows checks
-- expect no value in the new columns yet.

do $probe$
declare
  v_count bigint;
begin
  perform set_config('vcp.verify.validity.tracking_count', 'absent', false);
  perform set_config('vcp.verify.validity.quality_rows', 'absent', false);
  perform set_config('vcp.verify.validity.calibration_rows', 'absent', false);
  perform set_config('vcp.verify.validity.quality_with_values', 'absent', false);
  perform set_config('vcp.verify.validity.calibration_with_values', 'absent', false);

  if to_regclass('vcp.schema_migrations') is not null then
    execute $q$
      select count(*)::bigint
      from vcp.schema_migrations m
      where m.version = '20261205120000_vcp_validity_record'
    $q$ into v_count;
    perform set_config('vcp.verify.validity.tracking_count', v_count::text, false);
  end if;

  if to_regclass('vcp.test_quality') is not null then
    execute 'select count(*)::bigint from vcp.test_quality' into v_count;
    perform set_config('vcp.verify.validity.quality_rows', v_count::text, false);
  end if;

  if to_regclass('vcp.calibrations') is not null then
    execute 'select count(*)::bigint from vcp.calibrations' into v_count;
    perform set_config('vcp.verify.validity.calibration_rows', v_count::text, false);
  end if;

  begin
    execute $q$
      select count(*)::bigint
      from vcp.test_quality t
      where t.borderline_pass_count is not null
        or t.slow_answer_count is not null
        or t.slow_answer_threshold_ms is not null
        or t.median_latency_ms is not null
        or t.stop_reason is not null
    $q$ into v_count;
    perform set_config('vcp.verify.validity.quality_with_values', v_count::text, false);
  exception
    when undefined_column or undefined_table then
      perform set_config('vcp.verify.validity.quality_with_values', 'absent: ' || SQLERRM, false);
  end;

  begin
    execute $q$
      select count(*)::bigint
      from vcp.calibrations c
      where c.card_match_attempt_count is not null
        or c.card_match_disagreement_percent is not null
        or c.ruler_bar_measured_mm is not null
    $q$ into v_count;
    perform set_config('vcp.verify.validity.calibration_with_values', v_count::text, false);
  exception
    when undefined_column or undefined_table then
      perform set_config('vcp.verify.validity.calibration_with_values', 'absent: ' || SQLERRM, false);
  end;
end
$probe$;

with
expected_columns as (
  select *
  from (
    values
      (1, 'vcp.test_quality', 'borderline_pass_count', 'smallint'),
      (2, 'vcp.test_quality', 'slow_answer_count', 'smallint'),
      (3, 'vcp.test_quality', 'slow_answer_threshold_ms', 'integer'),
      (4, 'vcp.test_quality', 'median_latency_ms', 'integer'),
      (5, 'vcp.test_quality', 'stop_reason', 'text'),
      (6, 'vcp.calibrations', 'card_match_attempt_count', 'smallint'),
      (7, 'vcp.calibrations', 'card_match_disagreement_percent', 'double precision'),
      (8, 'vcp.calibrations', 'ruler_bar_measured_mm', 'double precision')
  ) as e(ord, rel, col, type)
),
col_shape as (
  select
    e.ord,
    e.col,
    e.type,
    (
      select
        pg_catalog.format_type(a.atttypid, a.atttypmod)
          || ' notnull=' || a.attnotnull::text
          || ' default=' || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), 'none')
          || ' commented=' || (pg_catalog.col_description(a.attrelid, a.attnum) is not null)::text
      from pg_catalog.pg_attribute a
      left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = to_regclass(e.rel)
        and a.attname = e.col
        and not a.attisdropped
    ) as observed
  from expected_columns e
),
expected_checks as (
  select *
  from (
    values
      (1, 'vcp.test_quality', 'test_quality_borderline_pass_count_chk', 'CHECK ((borderline_pass_count >= 0))'),
      (2, 'vcp.test_quality', 'test_quality_slow_answer_count_chk', 'CHECK ((slow_answer_count >= 0))'),
      (3, 'vcp.test_quality', 'test_quality_slow_answer_threshold_ms_chk', 'CHECK ((slow_answer_threshold_ms > 0))'),
      (4, 'vcp.test_quality', 'test_quality_median_latency_ms_chk', 'CHECK ((median_latency_ms >= 0))'),
      (5, 'vcp.calibrations', 'calibrations_card_match_attempt_count_chk', 'CHECK ((card_match_attempt_count >= 1))'),
      (6, 'vcp.calibrations', 'calibrations_card_match_disagreement_percent_chk', 'CHECK ((card_match_disagreement_percent >= (0)::double precision))'),
      (7, 'vcp.calibrations', 'calibrations_ruler_bar_measured_mm_chk', 'CHECK ((ruler_bar_measured_mm > (0)::double precision))')
  ) as e(ord, rel, conname, def)
),
check_shape as (
  select
    e.ord,
    e.conname,
    e.def,
    (
      select pg_catalog.pg_get_constraintdef(c.oid) || ' validated=' || c.convalidated::text
      from pg_catalog.pg_constraint c
      where c.conrelid = to_regclass(e.rel)
        and c.conname = e.conname
    ) as observed
  from expected_checks e
),
fn_list as (
  select f.ord, f.name, to_regprocedure(f.sig) as oid, f.body_md5, f.args, f.needles
  from (
    values
      (
        1,
        'vcp_upsert_test_quality',
        'public.vcp_upsert_test_quality(uuid, text, jsonb)',
        '2e7930ed41fa447c685a74be928f8145',
        'args=p_session_id uuid, p_eye text, p_quality jsonb returns=uuid',
        array['borderline_pass_count', 'slow_answer_count', 'slow_answer_threshold_ms', 'median_latency_ms', 'stop_reason']
      ),
      (
        2,
        'vcp_attach_calibration',
        'public.vcp_attach_calibration(uuid, jsonb)',
        '19afbe4316ecdc5e3ce5b1ccfe5dd86a',
        'args=p_session_id uuid, p_calibration jsonb returns=uuid',
        array['cardMatchAttemptCount', 'cardMatchDisagreementPercent', 'rulerBarMeasuredMm']
      )
  ) as f(ord, name, sig, body_md5, args, needles)
),
fn_meta as (
  select
    f.ord,
    f.name,
    f.body_md5,
    f.args,
    case
      when f.oid is null then 'absent'
      else pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''))
    end as observed_md5,
    case
      when f.oid is null then 'absent'
      else coalesce(
        (
          select pg_catalog.string_agg(n.needle, ', ' order by n.needle)
          from pg_catalog.unnest(f.needles) as n(needle)
          where pg_catalog.strpos(p.prosrc, n.needle) = 0
        ),
        'none missing'
      )
    end as missing_keys,
    case
      when f.oid is null then 'absent'
      else
        'args=' || pg_catalog.pg_get_function_identity_arguments(f.oid)
        || ' returns=' || pg_catalog.pg_get_function_result(f.oid)
    end as signature,
    case
      when f.oid is null then 'absent'
      else
        'secdef=' || p.prosecdef::text
        || ' owner=' || pg_catalog.pg_get_userbyid(p.proowner)::text
        || ' search_path_empty=' || (
          exists (
            select 1
            from pg_catalog.unnest(coalesce(p.proconfig, array[]::text[])) as cfg(val)
            where cfg.val = 'search_path=' or cfg.val = 'search_path=""'
          )
        )::text
    end as meta,
    case
      when f.oid is null then 'absent'
      else
        'anon=' || pg_catalog.has_function_privilege('anon', f.oid, 'EXECUTE')::text
        || ' authenticated=' || pg_catalog.has_function_privilege('authenticated', f.oid, 'EXECUTE')::text
        || ' service_role=' || pg_catalog.has_function_privilege('service_role', f.oid, 'EXECUTE')::text
        || ' public=' || (
          exists (
            select 1
            from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE'
          )
        )::text
        || ' postgres=' || pg_catalog.has_function_privilege('postgres', f.oid, 'EXECUTE')::text
    end as grants
  from fn_list f
  left join pg_catalog.pg_proc p on p.oid = f.oid
),
checks as (
  select
    1 as check_ord,
    'version_registered_once'::text as check_name,
    '1'::text as expected,
    coalesce(current_setting('vcp.verify.validity.tracking_count', true), 'absent')::text as observed,
    case
      when current_setting('vcp.verify.validity.tracking_count', true) = '1' then 'PASS'
      else 'FAIL'
    end::text as result
  union all
  select
    10 + c.ord,
    'column_' || c.col,
    c.type || ' notnull=false default=none commented=true',
    coalesce(c.observed, 'absent'),
    case when c.observed = c.type || ' notnull=false default=none commented=true' then 'PASS' else 'FAIL' end
  from col_shape c
  union all
  select
    20 + k.ord,
    'check_' || k.conname,
    k.def || ' validated=true',
    coalesce(k.observed, 'absent'),
    case when k.observed = k.def || ' validated=true' then 'PASS' else 'FAIL' end
  from check_shape k
  union all
  select
    30 + m.ord,
    'body_' || m.name,
    m.body_md5,
    m.observed_md5,
    case when m.observed_md5 = m.body_md5 then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    32 + m.ord,
    'new_keys_in_' || m.name,
    'none missing',
    m.missing_keys,
    case when m.missing_keys = 'none missing' then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    34 + m.ord,
    'signature_' || m.name,
    m.args,
    m.signature,
    case when m.signature = m.args then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    40 + m.ord,
    'meta_' || m.name,
    'secdef=true owner=postgres search_path_empty=true',
    m.meta,
    case when m.meta = 'secdef=true owner=postgres search_path_empty=true' then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    50 + m.ord,
    'grants_' || m.name,
    'anon=true authenticated=false service_role=false public=false postgres=true',
    m.grants,
    case
      when m.grants = 'anon=true authenticated=false service_role=false public=false postgres=true' then 'PASS'
      else 'FAIL'
    end
  from fn_meta m
  union all
  select
    61,
    'test_quality_rows_counted_compare_with_preflight',
    'any row count',
    'rows=' || coalesce(current_setting('vcp.verify.validity.quality_rows', true), 'absent'),
    case
      when current_setting('vcp.verify.validity.quality_rows', true) ~ '^[0-9]+$' then 'PASS'
      else 'FAIL'
    end
  union all
  select
    62,
    'calibrations_rows_counted_compare_with_preflight',
    'any row count',
    'rows=' || coalesce(current_setting('vcp.verify.validity.calibration_rows', true), 'absent'),
    case
      when current_setting('vcp.verify.validity.calibration_rows', true) ~ '^[0-9]+$' then 'PASS'
      else 'FAIL'
    end
  union all
  select
    63,
    'existing_test_quality_rows_have_no_new_values',
    '0',
    coalesce(current_setting('vcp.verify.validity.quality_with_values', true), 'absent'),
    case when current_setting('vcp.verify.validity.quality_with_values', true) = '0' then 'PASS' else 'FAIL' end
  union all
  select
    64,
    'existing_calibrations_have_no_new_values',
    '0',
    coalesce(current_setting('vcp.verify.validity.calibration_with_values', true), 'absent'),
    case when current_setting('vcp.verify.validity.calibration_with_values', true) = '0' then 'PASS' else 'FAIL' end
),
verdict as (
  select
    99 as check_ord,
    'verdict'::text as check_name,
    'MIGRATION VERIFIED'::text as expected,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL')
      then 'MIGRATION VERIFIED'
      else 'VERIFICATION FAILED: ' || (
        select pg_catalog.string_agg(c.check_name, ', ' order by c.check_ord)
        from checks c
        where c.result = 'FAIL'
      )
    end::text as observed,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL') then 'PASS'
      else 'FAIL'
    end::text as result
)
select "check", expected, observed, result
from (
  select check_ord, check_name as "check", expected, observed, result from checks
  union all
  select check_ord, check_name, expected, observed, result from verdict
) readout
order by check_ord;

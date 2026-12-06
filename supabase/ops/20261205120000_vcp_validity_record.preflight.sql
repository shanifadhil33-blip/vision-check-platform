-- PREFLIGHT. Read only. Paste into the Supabase SQL editor before the apply copy.
-- Version: 20261205120000_vcp_validity_record
-- Confirms the database is in the state the migration files describe:
-- this version is not registered, the latest registered version is
-- 20261107120000_vcp_distance_readings, both functions to be replaced exist
-- with their expected argument lists and their live bodies match the files
-- they come from, none of the eight new columns and none of the seven new
-- checks exist yet. Also counts the rows of vcp.test_quality and
-- vcp.calibrations, for the record: the verify file prints the same counts.
-- SAFE TO APPLY only if every check passes.
-- Expected live body hashes, carriage returns removed:
--   vcp_upsert_test_quality  eb49461a89d9839711d3ebfebea5757e (from 20261101120000_vcp_landolt)
--   vcp_attach_calibration   da6112240c84083036e9fe82ccdca76e (from 20260908140000_vcp_rpc_surface)
-- One final result set: check, expected, observed, result, plus a verdict
-- row. The Supabase CLI is never used. No BEGIN/COMMIT. Catalogues and
-- to_regclass only; never information_schema.
-- The probe below only SELECTs. A missing relation is a FAIL row, because
-- the table reads are dynamic and skipped when to_regclass returns null.
-- Run as postgres.

do $probe$
declare
  v_registered boolean;
  v_latest text;
  v_rows bigint;
begin
  perform set_config('vcp.preflight.validity.registered', 'absent', false);
  perform set_config('vcp.preflight.validity.latest', 'absent', false);
  perform set_config('vcp.preflight.validity.quality_rows', 'absent', false);
  perform set_config('vcp.preflight.validity.calibration_rows', 'absent', false);

  if to_regclass('vcp.schema_migrations') is not null then
    execute $q$
      select exists (
        select 1
        from vcp.schema_migrations m
        where m.version = '20261205120000_vcp_validity_record'
      )
    $q$ into v_registered;
    perform set_config(
      'vcp.preflight.validity.registered',
      case when v_registered then 'true' else 'false' end,
      false
    );
    execute $q$
      select max(m.version) from vcp.schema_migrations m
    $q$ into v_latest;
    perform set_config('vcp.preflight.validity.latest', coalesce(v_latest, 'none'), false);
  end if;

  if to_regclass('vcp.test_quality') is not null then
    execute 'select count(*)::bigint from vcp.test_quality' into v_rows;
    perform set_config('vcp.preflight.validity.quality_rows', v_rows::text, false);
  end if;

  if to_regclass('vcp.calibrations') is not null then
    execute 'select count(*)::bigint from vcp.calibrations' into v_rows;
    perform set_config('vcp.preflight.validity.calibration_rows', v_rows::text, false);
  end if;
end
$probe$;

with
new_columns as (
  select coalesce(
    pg_catalog.string_agg(c.relname || '.' || a.attname, ', ' order by c.relname, a.attname),
    'none'
  ) as present
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_class c on c.oid = a.attrelid
  where a.attrelid in (to_regclass('vcp.test_quality'), to_regclass('vcp.calibrations'))
    and a.attname in (
      'borderline_pass_count',
      'slow_answer_count',
      'slow_answer_threshold_ms',
      'median_latency_ms',
      'stop_reason',
      'card_match_attempt_count',
      'card_match_disagreement_percent',
      'ruler_bar_measured_mm'
    )
    and not a.attisdropped
),
new_checks as (
  select coalesce(pg_catalog.string_agg(c.conname, ', ' order by c.conname), 'none') as present
  from pg_catalog.pg_constraint c
  where c.conrelid in (to_regclass('vcp.test_quality'), to_regclass('vcp.calibrations'))
    and c.conname in (
      'test_quality_borderline_pass_count_chk',
      'test_quality_slow_answer_count_chk',
      'test_quality_slow_answer_threshold_ms_chk',
      'test_quality_median_latency_ms_chk',
      'calibrations_card_match_attempt_count_chk',
      'calibrations_card_match_disagreement_percent_chk',
      'calibrations_ruler_bar_measured_mm_chk'
    )
),
fn_list as (
  select f.ord, f.name, to_regprocedure(f.sig) as oid, f.body_md5
  from (
    values
      (1, 'vcp_upsert_test_quality', 'public.vcp_upsert_test_quality(uuid, text, jsonb)', 'eb49461a89d9839711d3ebfebea5757e'),
      (2, 'vcp_attach_calibration', 'public.vcp_attach_calibration(uuid, jsonb)', 'da6112240c84083036e9fe82ccdca76e')
  ) as f(ord, name, sig, body_md5)
),
fn_meta as (
  select
    f.ord,
    f.name,
    f.body_md5 as expected_md5,
    case
      when f.oid is null then 'absent'
      else pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''))
    end as observed_md5
  from fn_list f
  left join pg_catalog.pg_proc p on p.oid = f.oid
),
checks as (
  select
    1 as check_ord,
    'version_not_registered'::text as check_name,
    'false'::text as expected,
    coalesce(current_setting('vcp.preflight.validity.registered', true), 'absent')::text as observed,
    case
      when current_setting('vcp.preflight.validity.registered', true) = 'false' then 'PASS'
      else 'FAIL'
    end::text as result
  union all
  select
    2,
    'latest_registered_version',
    '20261107120000_vcp_distance_readings',
    coalesce(current_setting('vcp.preflight.validity.latest', true), 'absent'),
    case
      when current_setting('vcp.preflight.validity.latest', true) = '20261107120000_vcp_distance_readings' then 'PASS'
      else 'FAIL'
    end
  union all
  select
    2 + m.ord,
    'live_body_' || m.name,
    m.expected_md5,
    m.observed_md5,
    case when m.observed_md5 = m.expected_md5 then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    5,
    'new_columns_absent',
    'none',
    (select present from new_columns),
    case when (select present from new_columns) = 'none' then 'PASS' else 'FAIL' end
  union all
  select
    6,
    'new_checks_absent',
    'none',
    (select present from new_checks),
    case when (select present from new_checks) = 'none' then 'PASS' else 'FAIL' end
  union all
  select
    7,
    'test_quality_rows_counted',
    'any row count',
    'rows=' || coalesce(current_setting('vcp.preflight.validity.quality_rows', true), 'absent'),
    case
      when current_setting('vcp.preflight.validity.quality_rows', true) ~ '^[0-9]+$' then 'PASS'
      else 'FAIL'
    end
  union all
  select
    8,
    'calibrations_rows_counted',
    'any row count',
    'rows=' || coalesce(current_setting('vcp.preflight.validity.calibration_rows', true), 'absent'),
    case
      when current_setting('vcp.preflight.validity.calibration_rows', true) ~ '^[0-9]+$' then 'PASS'
      else 'FAIL'
    end
),
verdict as (
  select
    9 as check_ord,
    'verdict'::text as check_name,
    'SAFE TO APPLY'::text as expected,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL')
      then 'SAFE TO APPLY'
      else 'DO NOT APPLY: ' || (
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

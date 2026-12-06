-- EMERGENCY ONLY. Do not run unless told to.
-- Version: 20261205120000_vcp_validity_record
-- THIS SCRIPT RESTORES the state before 20261205120000_vcp_validity_record:
--   - restores public.vcp_upsert_test_quality to its body from
--     20261101120000_vcp_landolt (md5 eb49461a89d9839711d3ebfebea5757e)
--   - restores public.vcp_attach_calibration to its body from
--     20260908140000_vcp_rpc_surface (md5 da6112240c84083036e9fe82ccdca76e)
--   - restates their grants: EXECUTE for anon only, owner postgres
--   - drops the five vcp.test_quality columns and the three vcp.calibrations
--     columns added by this migration, with their checks
--   - deletes the tracking row for 20261205120000_vcp_validity_record
-- WHAT IT REOPENS: tests stop recording borderline passes, answer times and
-- the stop reason, and calibrations stop recording card-match quality. The
-- app keeps sending those keys; the restored functions ignore them, so tests
-- carry on. Rows written early still exist, without those values.
-- If any row holds a value in one of the eight columns, this script raises
-- and changes nothing, because dropping the columns would destroy that data.
-- Export it first and get explicit approval before removing it by hand.
-- One transaction: a failure rolls back the whole script.
-- After a refusal, run ROLLBACK on its own before anything else in the same editor tab.
-- The Supabase CLI is never used.

BEGIN;

do $guard$
begin
  if exists (
    select 1
    from vcp.test_quality t
    where t.borderline_pass_count is not null
      or t.slow_answer_count is not null
      or t.slow_answer_threshold_ms is not null
      or t.median_latency_ms is not null
      or t.stop_reason is not null
  ) or exists (
    select 1
    from vcp.calibrations c
    where c.card_match_attempt_count is not null
      or c.card_match_disagreement_percent is not null
      or c.ruler_bar_measured_mm is not null
  ) then
    raise exception
      'Rollback refused: validity record values exist. No rows or objects were changed.';
  end if;
end
$guard$;

-- ---------------------------------------------------------------------------
-- 1. Functions, restored first so no call ever reads a dropped column
-- ---------------------------------------------------------------------------

create or replace function public.vcp_upsert_test_quality(
  p_session_id uuid,
  p_eye text,
  p_quality jsonb
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $fn$
declare
  v_id uuid;
  v_exists boolean;
  v_existing_distance_requested_mm integer;
  v_modes text[];
begin
  if not exists (
    select 1 from vcp.sessions s where s.id = p_session_id
  ) then
    raise exception 'Session not found: %', p_session_id
      using errcode = 'V0001';
  end if;

  if p_quality is null or pg_catalog.jsonb_typeof(p_quality) <> 'object' then
    p_quality := '{}'::pg_catalog.jsonb;
  end if;

  select true, t.distance_requested_mm
  into v_exists, v_existing_distance_requested_mm
  from vcp.test_quality t
  where t.session_id = p_session_id
    and t.eye = p_eye;

  if not found then
    v_exists := false;
    v_existing_distance_requested_mm := null;
  end if;

  if not v_exists and not (p_quality ? 'distance_requested_mm') then
    raise exception 'Missing required test quality key: distance_requested_mm'
      using errcode = 'V0004';
  end if;

  if p_quality ? 'monitoring_modes_active' then
    select coalesce(pg_catalog.array_agg(t.value order by t.ordinality), array[]::pg_catalog.text[])
    into v_modes
    from pg_catalog.jsonb_array_elements_text(p_quality -> 'monitoring_modes_active')
      with ordinality as t(value, ordinality);
  else
    v_modes := null;
  end if;

  insert into vcp.test_quality (
    session_id,
    eye,
    calibration_id,
    distance_requested_mm,
    distance_observed_min_mm,
    distance_observed_max_mm,
    distance_confidence,
    monitoring_modes_active,
    renderable_finest_logmar,
    renderable_coarsest_logmar,
    finest_limited_by,
    coarsest_limited_by,
    screen_limited,
    bounded_result_reason,
    response_consistency,
    not_sure_count,
    reversals,
    retries,
    interruptions,
    ambient_light_estimate,
    distance_recommended_mm,
    distance_chosen_mm,
    final_logmar_step_index,
    final_snellen_label,
    test_mode
  ) values (
    p_session_id,
    p_eye,
    case
      when p_quality ? 'calibration_id'
      then (p_quality ->> 'calibration_id')::uuid
      else null
    end,
    -- NOT NULL is checked before ON CONFLICT, so the existing value must be
    -- supplied here rather than only in the DO UPDATE branch.
    coalesce(
      (p_quality ->> 'distance_requested_mm')::integer,
      v_existing_distance_requested_mm
    ),
    case
      when p_quality ? 'distance_observed_min_mm'
      then (p_quality ->> 'distance_observed_min_mm')::double precision
      else null
    end,
    case
      when p_quality ? 'distance_observed_max_mm'
      then (p_quality ->> 'distance_observed_max_mm')::double precision
      else null
    end,
    case
      when p_quality ? 'distance_confidence'
      then (p_quality ->> 'distance_confidence')::double precision
      else null
    end,
    coalesce(v_modes, array[]::pg_catalog.text[]),
    case
      when p_quality ? 'renderable_finest_logmar'
      then (p_quality ->> 'renderable_finest_logmar')::numeric(4, 2)
      else null
    end,
    case
      when p_quality ? 'renderable_coarsest_logmar'
      then (p_quality ->> 'renderable_coarsest_logmar')::numeric(4, 2)
      else null
    end,
    case
      when p_quality ? 'finest_limited_by' then p_quality ->> 'finest_limited_by'
      else null
    end,
    case
      when p_quality ? 'coarsest_limited_by' then p_quality ->> 'coarsest_limited_by'
      else null
    end,
    case
      when p_quality ? 'screen_limited'
      then (p_quality ->> 'screen_limited')::boolean
      else false
    end,
    case
      when p_quality ? 'bounded_result_reason'
      then p_quality ->> 'bounded_result_reason'
      else null
    end,
    case
      when p_quality ? 'response_consistency'
      then (p_quality ->> 'response_consistency')::double precision
      else null
    end,
    case
      when p_quality ? 'not_sure_count'
      then (p_quality ->> 'not_sure_count')::integer
      else 0
    end,
    case
      when p_quality ? 'reversals' then (p_quality ->> 'reversals')::integer
      else 0
    end,
    case
      when p_quality ? 'retries' then (p_quality ->> 'retries')::integer
      else 0
    end,
    case
      when p_quality ? 'interruptions'
      then (p_quality ->> 'interruptions')::integer
      else 0
    end,
    case
      when p_quality ? 'ambient_light_estimate'
      then (p_quality ->> 'ambient_light_estimate')::double precision
      else null
    end,
    case
      when p_quality ? 'distance_recommended_mm'
      then (p_quality ->> 'distance_recommended_mm')::integer
      else null
    end,
    case
      when p_quality ? 'distance_chosen_mm'
      then (p_quality ->> 'distance_chosen_mm')::integer
      else null
    end,
    case
      when p_quality ? 'final_logmar_step_index'
      then (p_quality ->> 'final_logmar_step_index')::smallint
      else null
    end,
    case
      when p_quality ? 'final_snellen_label'
      then p_quality ->> 'final_snellen_label'
      else null
    end,
    -- Landolt C key. Absent writes letters, the column default, as before.
    case
      when p_quality ? 'test_mode'
      then p_quality ->> 'test_mode'
      else 'letters'
    end
  )
  on conflict on constraint test_quality_session_id_eye_key
  do update set
    calibration_id = case
      when p_quality ? 'calibration_id'
      then (p_quality ->> 'calibration_id')::uuid
      else vcp.test_quality.calibration_id
    end,
    distance_requested_mm = case
      when p_quality ? 'distance_requested_mm'
      then (p_quality ->> 'distance_requested_mm')::integer
      else vcp.test_quality.distance_requested_mm
    end,
    distance_observed_min_mm = case
      when p_quality ? 'distance_observed_min_mm'
      then (p_quality ->> 'distance_observed_min_mm')::double precision
      else vcp.test_quality.distance_observed_min_mm
    end,
    distance_observed_max_mm = case
      when p_quality ? 'distance_observed_max_mm'
      then (p_quality ->> 'distance_observed_max_mm')::double precision
      else vcp.test_quality.distance_observed_max_mm
    end,
    distance_confidence = case
      when p_quality ? 'distance_confidence'
      then (p_quality ->> 'distance_confidence')::double precision
      else vcp.test_quality.distance_confidence
    end,
    monitoring_modes_active = case
      when p_quality ? 'monitoring_modes_active' then v_modes
      else vcp.test_quality.monitoring_modes_active
    end,
    renderable_finest_logmar = case
      when p_quality ? 'renderable_finest_logmar'
      then (p_quality ->> 'renderable_finest_logmar')::numeric(4, 2)
      else vcp.test_quality.renderable_finest_logmar
    end,
    renderable_coarsest_logmar = case
      when p_quality ? 'renderable_coarsest_logmar'
      then (p_quality ->> 'renderable_coarsest_logmar')::numeric(4, 2)
      else vcp.test_quality.renderable_coarsest_logmar
    end,
    finest_limited_by = case
      when p_quality ? 'finest_limited_by'
      then p_quality ->> 'finest_limited_by'
      else vcp.test_quality.finest_limited_by
    end,
    coarsest_limited_by = case
      when p_quality ? 'coarsest_limited_by'
      then p_quality ->> 'coarsest_limited_by'
      else vcp.test_quality.coarsest_limited_by
    end,
    screen_limited = case
      when p_quality ? 'screen_limited'
      then (p_quality ->> 'screen_limited')::boolean
      else vcp.test_quality.screen_limited
    end,
    bounded_result_reason = case
      when p_quality ? 'bounded_result_reason'
      then p_quality ->> 'bounded_result_reason'
      else vcp.test_quality.bounded_result_reason
    end,
    response_consistency = case
      when p_quality ? 'response_consistency'
      then (p_quality ->> 'response_consistency')::double precision
      else vcp.test_quality.response_consistency
    end,
    not_sure_count = case
      when p_quality ? 'not_sure_count'
      then (p_quality ->> 'not_sure_count')::integer
      else vcp.test_quality.not_sure_count
    end,
    reversals = case
      when p_quality ? 'reversals'
      then (p_quality ->> 'reversals')::integer
      else vcp.test_quality.reversals
    end,
    retries = case
      when p_quality ? 'retries'
      then (p_quality ->> 'retries')::integer
      else vcp.test_quality.retries
    end,
    interruptions = case
      when p_quality ? 'interruptions'
      then (p_quality ->> 'interruptions')::integer
      else vcp.test_quality.interruptions
    end,
    ambient_light_estimate = case
      when p_quality ? 'ambient_light_estimate'
      then (p_quality ->> 'ambient_light_estimate')::double precision
      else vcp.test_quality.ambient_light_estimate
    end,
    distance_recommended_mm = case
      when p_quality ? 'distance_recommended_mm'
      then (p_quality ->> 'distance_recommended_mm')::integer
      else vcp.test_quality.distance_recommended_mm
    end,
    distance_chosen_mm = case
      when p_quality ? 'distance_chosen_mm'
      then (p_quality ->> 'distance_chosen_mm')::integer
      else vcp.test_quality.distance_chosen_mm
    end,
    final_logmar_step_index = case
      when p_quality ? 'final_logmar_step_index'
      then (p_quality ->> 'final_logmar_step_index')::smallint
      else vcp.test_quality.final_logmar_step_index
    end,
    final_snellen_label = case
      when p_quality ? 'final_snellen_label'
      then p_quality ->> 'final_snellen_label'
      else vcp.test_quality.final_snellen_label
    end,
    test_mode = case
      when p_quality ? 'test_mode'
      then p_quality ->> 'test_mode'
      else vcp.test_quality.test_mode
    end
  returning id into v_id;

  return v_id;
end;
$fn$;

alter function public.vcp_upsert_test_quality(uuid, text, jsonb) owner to postgres;

create or replace function public.vcp_attach_calibration(
  p_session_id uuid,
  p_calibration jsonb
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $fn$
declare
  v_id uuid;
  v_key text;
  v_required text[] := array[
    'cssPxPerMm',
    'cardWidthCssPx',
    'devicePixelRatio',
    'viewportWidthCssPx',
    'viewportHeightCssPx',
    'screenWidthCssPx',
    'screenHeightCssPx',
    'userAgent',
    'createdAtIso',
    'method',
    'verifications'
  ];
begin
  if not exists (
    select 1 from vcp.sessions s where s.id = p_session_id
  ) then
    raise exception 'Session not found: %', p_session_id
      using errcode = 'V0001';
  end if;

  if p_calibration is null or pg_catalog.jsonb_typeof(p_calibration) <> 'object' then
    raise exception 'Missing required calibration key: cssPxPerMm'
      using errcode = 'V0004';
  end if;

  foreach v_key in array v_required loop
    if not (p_calibration ? v_key) then
      raise exception 'Missing required calibration key: %', v_key
        using errcode = 'V0004';
    end if;
  end loop;

  insert into vcp.calibrations (
    session_id,
    css_px_per_mm,
    card_width_css_px,
    device_pixel_ratio,
    viewport_width_css_px,
    viewport_height_css_px,
    screen_width_css_px,
    screen_height_css_px,
    user_agent,
    method,
    calibrated_at,
    verifications
  ) values (
    p_session_id,
    (p_calibration ->> 'cssPxPerMm')::double precision,
    (p_calibration ->> 'cardWidthCssPx')::double precision,
    (p_calibration ->> 'devicePixelRatio')::double precision,
    (p_calibration ->> 'viewportWidthCssPx')::integer,
    (p_calibration ->> 'viewportHeightCssPx')::integer,
    (p_calibration ->> 'screenWidthCssPx')::integer,
    (p_calibration ->> 'screenHeightCssPx')::integer,
    p_calibration ->> 'userAgent',
    p_calibration ->> 'method',
    (p_calibration ->> 'createdAtIso')::timestamptz,
    p_calibration -> 'verifications'
  )
  returning id into v_id;

  return v_id;
end;
$fn$;

alter function public.vcp_attach_calibration(uuid, jsonb) owner to postgres;

revoke all on function public.vcp_upsert_test_quality(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_upsert_test_quality(uuid, text, jsonb) to anon;

revoke all on function public.vcp_attach_calibration(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_attach_calibration(uuid, jsonb) to anon;

-- ---------------------------------------------------------------------------
-- 2. Columns and their checks
-- ---------------------------------------------------------------------------

alter table vcp.test_quality
  drop constraint test_quality_borderline_pass_count_chk,
  drop constraint test_quality_slow_answer_count_chk,
  drop constraint test_quality_slow_answer_threshold_ms_chk,
  drop constraint test_quality_median_latency_ms_chk,
  drop column borderline_pass_count,
  drop column slow_answer_count,
  drop column slow_answer_threshold_ms,
  drop column median_latency_ms,
  drop column stop_reason;

alter table vcp.calibrations
  drop constraint calibrations_card_match_attempt_count_chk,
  drop constraint calibrations_card_match_disagreement_percent_chk,
  drop constraint calibrations_ruler_bar_measured_mm_chk,
  drop column card_match_attempt_count,
  drop column card_match_disagreement_percent,
  drop column ruler_bar_measured_mm;

-- ---------------------------------------------------------------------------
-- 3. Tracking row
-- ---------------------------------------------------------------------------

delete from vcp.schema_migrations
where version = '20261205120000_vcp_validity_record';

COMMIT;

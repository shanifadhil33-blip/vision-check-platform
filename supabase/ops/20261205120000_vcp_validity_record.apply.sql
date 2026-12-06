-- APPLY COPY. Paste this file only into the Supabase SQL editor.
-- Git record (never executed): supabase/migrations/20261205120000_vcp_validity_record.sql
-- Version: 20261205120000_vcp_validity_record
-- The body is identical to the git record. The tracking insert is in this
-- same transaction so a failure leaves nothing registered.
-- The Supabase CLI is never used.
--
-- WHAT THIS MIGRATION DOES
-- The technical validity record. Every test keeps one vcp.test_quality row,
-- written at the start, at each size close, at the end and when it stops
-- early; the calibration record keeps its card-match quality.
--   1. vcp.test_quality: borderline_pass_count smallint, slow_answer_count
--      smallint, slow_answer_threshold_ms integer, median_latency_ms integer,
--      stop_reason text. All nullable, no defaults. Checks: the three counts
--      and the median at least 0, the threshold over 0.
--   2. vcp.calibrations: card_match_attempt_count smallint (at least 1),
--      card_match_disagreement_percent double precision (at least 0),
--      ruler_bar_measured_mm double precision (over 0). All nullable.
--   3. vcp_upsert_test_quality reads the five new keys: on insert the key or
--      null, on update the key or the stored value. Argument list unchanged.
--   4. vcp_attach_calibration reads cardMatchAttemptCount,
--      cardMatchDisagreementPercent and rulerBarMeasuredMm from the same jsonb,
--      null when absent. Argument list and required keys unchanged.
-- With the new keys absent, each function writes exactly the row it wrote
-- before. No existing column, check, argument list or grant changes.
--
-- Custom SQLSTATE contract (client code depends on these; do not renumber):
--   V0001 session not found
--   V0002 version conflict, expected version did not match
--   V0003 presentation does not belong to that session
--   V0004 required key missing from a jsonb argument
--   V0005 no presentation row updated, id missing or wrong session
--   V0006 concurrent submission in flight, safe to retry
--   V0007 test mode set after the session left status created
--   V0008 distance readings batch refused
-- This migration adds no new code.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. vcp.test_quality: five columns, all nullable, no defaults
-- ---------------------------------------------------------------------------

alter table vcp.test_quality
  add column borderline_pass_count smallint null,
  add column slow_answer_count smallint null,
  add column slow_answer_threshold_ms integer null,
  add column median_latency_ms integer null,
  add column stop_reason text null;

alter table vcp.test_quality
  add constraint test_quality_borderline_pass_count_chk check (borderline_pass_count >= 0),
  add constraint test_quality_slow_answer_count_chk check (slow_answer_count >= 0),
  add constraint test_quality_slow_answer_threshold_ms_chk check (slow_answer_threshold_ms > 0),
  add constraint test_quality_median_latency_ms_chk check (median_latency_ms >= 0);

comment on column vcp.test_quality.borderline_pass_count is
  'Sizes passed at exactly the pass mark: letters 3 of 5, Landolt C one wrong. Scored answers only.';
comment on column vcp.test_quality.slow_answer_count is
  'Scored answers with latency_ms strictly over slow_answer_threshold_ms. Answers with no latency are left out.';
comment on column vcp.test_quality.slow_answer_threshold_ms is
  'The slow limit the count used, in ms (10000 at the time of writing).';
comment on column vcp.test_quality.median_latency_ms is
  'Median latency_ms of the scored answers with a latency; the rounded mean of the middle two for an even count.';
comment on column vcp.test_quality.stop_reason is
  'Why a test ended early: the close reason, or setup_calibration, setup_zoom, setup_window. Null for a finished test.';

-- ---------------------------------------------------------------------------
-- 2. vcp.calibrations: three columns, all nullable, no defaults
-- ---------------------------------------------------------------------------

alter table vcp.calibrations
  add column card_match_attempt_count smallint null,
  add column card_match_disagreement_percent double precision null,
  add column ruler_bar_measured_mm double precision null;

alter table vcp.calibrations
  add constraint calibrations_card_match_attempt_count_chk check (card_match_attempt_count >= 1),
  add constraint calibrations_card_match_disagreement_percent_chk check (card_match_disagreement_percent >= 0),
  add constraint calibrations_ruler_bar_measured_mm_chk check (ruler_bar_measured_mm > 0);

comment on column vcp.calibrations.card_match_attempt_count is
  'How many card matches were made. Written by vcp_attach_calibration from cardMatchAttemptCount.';
comment on column vcp.calibrations.card_match_disagreement_percent is
  'Disagreement between the two card matches used, in percent. From cardMatchDisagreementPercent.';
comment on column vcp.calibrations.ruler_bar_measured_mm is
  'The ruler bar reading in mm, for ruler-bar calibrations. From rulerBarMeasuredMm.';

-- ---------------------------------------------------------------------------
-- 3. public.vcp_upsert_test_quality (body replaced, arguments unchanged)
-- Previous body: supabase/migrations/20261101120000_vcp_landolt.sql
-- Adds the optional keys borderline_pass_count, slow_answer_count,
-- slow_answer_threshold_ms, median_latency_ms and stop_reason, read the same
-- way as the existing keys. Nothing else changes.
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
    test_mode,
    borderline_pass_count,
    slow_answer_count,
    slow_answer_threshold_ms,
    median_latency_ms,
    stop_reason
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
    end,
    -- Validity record keys. Absent writes null.
    case
      when p_quality ? 'borderline_pass_count'
      then (p_quality ->> 'borderline_pass_count')::smallint
      else null
    end,
    case
      when p_quality ? 'slow_answer_count'
      then (p_quality ->> 'slow_answer_count')::smallint
      else null
    end,
    case
      when p_quality ? 'slow_answer_threshold_ms'
      then (p_quality ->> 'slow_answer_threshold_ms')::integer
      else null
    end,
    case
      when p_quality ? 'median_latency_ms'
      then (p_quality ->> 'median_latency_ms')::integer
      else null
    end,
    case
      when p_quality ? 'stop_reason'
      then p_quality ->> 'stop_reason'
      else null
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
    end,
    -- Validity record keys. Absent keeps the stored value.
    borderline_pass_count = case
      when p_quality ? 'borderline_pass_count'
      then (p_quality ->> 'borderline_pass_count')::smallint
      else vcp.test_quality.borderline_pass_count
    end,
    slow_answer_count = case
      when p_quality ? 'slow_answer_count'
      then (p_quality ->> 'slow_answer_count')::smallint
      else vcp.test_quality.slow_answer_count
    end,
    slow_answer_threshold_ms = case
      when p_quality ? 'slow_answer_threshold_ms'
      then (p_quality ->> 'slow_answer_threshold_ms')::integer
      else vcp.test_quality.slow_answer_threshold_ms
    end,
    median_latency_ms = case
      when p_quality ? 'median_latency_ms'
      then (p_quality ->> 'median_latency_ms')::integer
      else vcp.test_quality.median_latency_ms
    end,
    stop_reason = case
      when p_quality ? 'stop_reason'
      then p_quality ->> 'stop_reason'
      else vcp.test_quality.stop_reason
    end
  returning id into v_id;

  return v_id;
end;
$fn$;

alter function public.vcp_upsert_test_quality(uuid, text, jsonb) owner to postgres;

-- ---------------------------------------------------------------------------
-- 4. public.vcp_attach_calibration (body replaced, arguments unchanged)
-- Previous body: supabase/migrations/20260908140000_vcp_rpc_surface.sql
-- Adds the optional keys cardMatchAttemptCount, cardMatchDisagreementPercent
-- and rulerBarMeasuredMm. The required keys and their checks are unchanged.
-- ---------------------------------------------------------------------------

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
    verifications,
    card_match_attempt_count,
    card_match_disagreement_percent,
    ruler_bar_measured_mm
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
    p_calibration -> 'verifications',
    -- Card-match quality keys, camelCase like the keys above. Absent writes null.
    case
      when p_calibration ? 'cardMatchAttemptCount'
      then (p_calibration ->> 'cardMatchAttemptCount')::smallint
      else null
    end,
    case
      when p_calibration ? 'cardMatchDisagreementPercent'
      then (p_calibration ->> 'cardMatchDisagreementPercent')::double precision
      else null
    end,
    case
      when p_calibration ? 'rulerBarMeasuredMm'
      then (p_calibration ->> 'rulerBarMeasuredMm')::double precision
      else null
    end
  )
  returning id into v_id;

  return v_id;
end;
$fn$;

alter function public.vcp_attach_calibration(uuid, jsonb) owner to postgres;

-- ---------------------------------------------------------------------------
-- Grants. Same end state as before: EXECUTE for anon only, the owner postgres
-- keeps EXECUTE. Restated for both replaced functions.
-- ---------------------------------------------------------------------------

revoke all on function public.vcp_upsert_test_quality(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_upsert_test_quality(uuid, text, jsonb) to anon;

revoke all on function public.vcp_attach_calibration(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_attach_calibration(uuid, jsonb) to anon;

-- Tracking registration (apply copy only). Same transaction as the body.
insert into vcp.schema_migrations (version)
  values ('20261205120000_vcp_validity_record');

COMMIT;

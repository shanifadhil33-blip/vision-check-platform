/**
 * What the Landolt C page saves, as pure builders: no document, no network.
 * The controller passes the C it drew; every saved size and direction is
 * read from that one object.
 */

import { mmToCssPx } from "@/lib/calibration";
import { letterHeightMmForLogMar, strokeWidthMmForLogMar } from "@/lib/acuity/logmar";
import type { CAttempt, CResult, LandoltDirection } from "@/lib/acuity/landoltStaircase";
import { distanceAndRangeFields, type DistanceAndRangeFields } from "@/lib/acuity/qualityRecord";
import { landoltLabelForStep } from "@/lib/acuity/landoltLabel";
import {
  LANDOLT_CROWDING_BAR_LENGTH_UNITS,
  LANDOLT_CROWDING_BAR_THICKNESS_UNITS,
  LANDOLT_CROWDING_GAP_UNITS,
  landoltCrowdedBars,
} from "@/lib/acuity/landoltShape";
import type { LandoltCrowding, LandoltEye } from "@/lib/acuity/landoltWording";
import type { PresentationPayload } from "@/lib/db/payloads";
import type { Json } from "@/lib/db/types";
import { landoltCrowdingOf, type LandoltRunContext } from "@/lib/session/loopState";

export const LANDOLT_CLIENT_BUILD = "m10-landolt-crowding-1";
export const QUICK_CLIENT_BUILD = "m11-landolt-quick-1";

/** The build saved on the session and in test_started: the quick check has its own. */
export function landoltClientBuildOf(run: Pick<LandoltRunContext, "journey">): string {
  return run.journey === "quick" ? QUICK_CLIENT_BUILD : LANDOLT_CLIENT_BUILD;
}

/**
 * crowding_spec of every crowded C presentation, read from the shared
 * geometry constants so the record always says what was drawn.
 * Bar sizes and the gap are in strokes (1 stroke = 1/5 of the C).
 */
export function landoltCrowdingSpec(): { [key: string]: Json } {
  return {
    type: "landolt_bars",
    bar_count: landoltCrowdedBars().length,
    gap_strokes: LANDOLT_CROWDING_GAP_UNITS,
    bar_thickness_strokes: LANDOLT_CROWDING_BAR_THICKNESS_UNITS,
    bar_length_strokes: LANDOLT_CROWDING_BAR_LENGTH_UNITS,
  };
}

/** Closes a session left open by a reload of the C page. */
export const RELOAD_CLOSE_REASON = "landolt_reload";

/** The C as drawn: the canvas reports these same values back after drawing. */
export type ShownC = {
  readonly trialIndex: number;
  readonly stepIndex: number;
  readonly direction: LandoltDirection;
  readonly practice: boolean;
};

/**
 * What the canvas reports it drew. Compared with the planned C and the run's
 * C type before anything is saved.
 */
export type DrawnC = {
  readonly drawnDirection: LandoltDirection;
  readonly drawnStepIndex: number;
  readonly drawnCrowded: boolean;
};

/**
 * True only when the canvas drew the planned direction and size, with bars
 * exactly when the run is crowded. Anything else is a C that must not be saved.
 */
export function drawnCMatchesPlan(
  drawn: DrawnC,
  shown: Pick<ShownC, "direction" | "stepIndex">,
  crowding: LandoltCrowding,
): boolean {
  return (
    drawn.drawnDirection === shown.direction &&
    drawn.drawnStepIndex === shown.stepIndex &&
    drawn.drawnCrowded === (crowding === "crowded")
  );
}

/**
 * actualLetterHeightDevicePx is the C alone: the canvas measures the C before
 * it draws any bar. crowding is required, so every caller states the C type;
 * isolated sends no crowding_spec key, exactly as before the C type existed.
 */
export function landoltPresentationPayload(input: {
  shown: ShownC;
  eye: LandoltEye;
  crowding: LandoltCrowding;
  distanceMm: number;
  cssPxPerMm: number;
  devicePixelRatio: number;
  actualLetterHeightDevicePx: number;
  renderedAtIso: string;
  visibilityConfirmed: boolean;
}): PresentationPayload {
  const logMar = input.shown.stepIndex / 10;
  const letterHeightMm = letterHeightMmForLogMar(logMar, input.distanceMm);
  const strokeWidthMm = strokeWidthMmForLogMar(logMar, input.distanceMm);
  const letterHeightCssPx = mmToCssPx(letterHeightMm, input.cssPxPerMm);
  const payload: PresentationPayload = {
    trial_index: input.shown.trialIndex,
    eye: input.eye,
    logmar_step_index: input.shown.stepIndex,
    requested_letter_height_mm: letterHeightMm,
    requested_stroke_width_mm: strokeWidthMm,
    requested_letter_height_css_px: letterHeightCssPx,
    requested_letter_height_device_px: letterHeightCssPx * input.devicePixelRatio,
    optotypes: ["C"],
    target_index: 0,
    format: "landolt",
    distance_mm_requested: input.distanceMm,
    actual_letter_height_device_px: input.actualLetterHeightDevicePx,
    rendered_at: input.renderedAtIso,
    visibility_confirmed: input.visibilityConfirmed,
    landolt_direction: input.shown.direction,
    is_practice: input.shown.practice,
  };
  if (input.crowding === "crowded") {
    payload.crowding_spec = landoltCrowdingSpec();
  }
  return payload;
}

export function landoltTestStartedPayload(input: {
  run: LandoltRunContext;
  distanceMm: number;
}): { [key: string]: Json } {
  return {
    test_mode: "landolt",
    eye: input.run.eye,
    correction: input.run.correction,
    crowding: landoltCrowdingOf(input.run),
    distance_mm: input.distanceMm,
    step_indices: [...input.run.stepIndices],
    finest_limited_by: input.run.finestLimitedBy,
    coarsest_limited_by: input.run.coarsestLimitedBy,
    client_build: landoltClientBuildOf(input.run),
    ...(input.run.journey === undefined ? {} : { journey: input.run.journey }),
  };
}

/** Event c_size_closed, one per size the module closes. */
export function cSizeClosedPayload(attempt: CAttempt): { [key: string]: Json } {
  return {
    step_index: attempt.stepIndex,
    outcomes: [...attempt.outcomes],
    correct: attempt.correct,
    wrong: attempt.wrong,
    not_sure: attempt.notSure,
    voids: attempt.voids,
    passed: attempt.passed,
  };
}

export type LandoltTestQualityPayload = DistanceAndRangeFields & {
  screen_limited: boolean;
  not_sure_count: number;
  interruptions: number;
  test_mode: "landolt";
  bounded_result_reason: CResult["kind"];
  final_logmar_step_index?: number;
  final_snellen_label?: string;
};

/**
 * The test_quality row for a finished C run. final_* is written for measured,
 * test-floor and screen-limited; bounded_result_reason for every kind,
 * measured included, the same as the letter test.
 * interruptions counts scored voids only: a voided practice C keeps its
 * trial_voided event but is left out of the count.
 */
export function landoltTestQualityPayload(input: {
  result: CResult;
  run: LandoltRunContext;
  distanceMm: number;
  notSureCount: number;
  practiceTrialIndices: readonly number[];
}): LandoltTestQualityPayload {
  const payload: LandoltTestQualityPayload = {
    ...distanceAndRangeFields(input.run, input.distanceMm),
    screen_limited: input.result.kind === "screen-limited",
    not_sure_count: input.notSureCount,
    interruptions: landoltScoredVoidCount(input.run.voidedTrialIndices, input.practiceTrialIndices),
    test_mode: "landolt",
    bounded_result_reason: input.result.kind,
  };
  if (
    input.result.kind === "measured" ||
    input.result.kind === "test-floor" ||
    input.result.kind === "screen-limited"
  ) {
    payload.final_logmar_step_index = input.result.stepIndex;
    payload.final_snellen_label = landoltLabelForStep(input.result.stepIndex);
  }
  return payload;
}

/**
 * Every Landolt quality write carries test_mode landolt, so a row written at
 * the start, at a size close or at an early stop is never left as letters.
 */
export function withLandoltTestMode<T extends object>(fields: T): T & { test_mode: "landolt" } {
  return { ...fields, test_mode: "landolt" };
}

/** Voided Cs that were scored: a voided practice C is left out. */
export function landoltScoredVoidCount(
  voidedTrialIndices: readonly number[],
  practiceTrialIndices: readonly number[],
): number {
  const practice = new Set(practiceTrialIndices);
  return voidedTrialIndices.filter((trialIndex) => !practice.has(trialIndex)).length;
}

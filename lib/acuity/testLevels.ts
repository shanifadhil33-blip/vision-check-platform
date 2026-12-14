/**
 * Which logMAR step indices this screen can draw at this distance.
 * Pure numbers in, step indices out (AGENTS.md rule 1).
 */

import { letterHeightMmForLogMar } from "./logmar";
import { canRenderLogMar, CROWDING_WIDTH_LETTER_MULTIPLE } from "./renderableRange";
import { LANDOLT_CROWDED_SIZE_MULTIPLE } from "./landoltShape";

/** Finest step the test is allowed to use: logMAR −0.1 (6/5). */
export const FINEST_TESTED_STEP_INDEX = -1;

/** Coarsest step the test is allowed to use: logMAR 1.0. */
export const COARSEST_TESTED_STEP_INDEX = 10;

/** Clear space kept inside each viewport edge, in CSS pixels. */
export const VIEWPORT_MARGIN_CSS_PX = 64;

/** Extra CSS pixels above the canvas for the response arrow. */
export const ARROW_ALLOWANCE_CSS_PX = 48;

/**
 * "landolt-crowded" is one C inside its four bars: the whole target is
 * LANDOLT_CROWDED_BOX_UNITS / LANDOLT_BOX_UNITS (9/5) of the C's size, wide
 * and tall.
 */
export type TestFormat = "flanked-triplet" | "single" | "landolt-crowded";

export type LevelLimit = "screen-resolution" | "viewport-size" | "requested-bound";

export type TestLevels = {
  stepIndices: number[];
  finestLimitedBy: LevelLimit;
  coarsestLimitedBy: LevelLimit;
};

function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than 0`);
  }
}

function widthLetterMultiple(format: TestFormat): number {
  if (format === "flanked-triplet") {
    return CROWDING_WIDTH_LETTER_MULTIPLE;
  }
  if (format === "landolt-crowded") {
    return LANDOLT_CROWDED_SIZE_MULTIPLE;
  }
  return 1;
}

function heightLetterMultiple(format: TestFormat): number {
  if (format === "landolt-crowded") {
    return LANDOLT_CROWDED_SIZE_MULTIPLE;
  }
  return 1;
}

/**
 * A level is drawable when it passes the Carkeet pitch check, and it fits when
 * the row is no wider than the viewport minus the margin and the letter plus
 * the arrow allowance is no taller than the viewport minus the margin.
 * Same inequality direction as the flanked-triplet filter: exclude a level
 * when widthMultiple * h > width − 64, or heightMultiple * h + 48 > height − 64.
 * heightMultiple is 1 for every format but "landolt-crowded".
 */
function levelFitsViewport(
  letterHeightCssPx: number,
  widthMultiple: number,
  heightMultiple: number,
  viewportWidthCssPx: number,
  viewportHeightCssPx: number,
): boolean {
  const widthNeededCssPx = widthMultiple * letterHeightCssPx;
  const heightNeededCssPx = heightMultiple * letterHeightCssPx + ARROW_ALLOWANCE_CSS_PX;
  return (
    widthNeededCssPx <= viewportWidthCssPx - VIEWPORT_MARGIN_CSS_PX &&
    heightNeededCssPx <= viewportHeightCssPx - VIEWPORT_MARGIN_CSS_PX
  );
}

export function computeTestLevels(input: {
  distanceMm: number;
  pixelPitchMm: number;
  cssPxPerMm: number;
  viewportWidthCssPx: number;
  viewportHeightCssPx: number;
  format: TestFormat;
  /**
   * Finest step to try. Defaults to FINEST_TESTED_STEP_INDEX (the letter
   * floor), which gives exactly the levels this function gave before the
   * option existed. Only the Landolt C passes a finer bound.
   */
  finestStepIndex?: number;
}): TestLevels {
  assertPositiveFinite("distanceMm", input.distanceMm);
  assertPositiveFinite("pixelPitchMm", input.pixelPitchMm);
  assertPositiveFinite("cssPxPerMm", input.cssPxPerMm);
  assertPositiveFinite("viewportWidthCssPx", input.viewportWidthCssPx);
  assertPositiveFinite("viewportHeightCssPx", input.viewportHeightCssPx);

  const finestStepIndex = input.finestStepIndex ?? FINEST_TESTED_STEP_INDEX;
  if (!Number.isInteger(finestStepIndex) || finestStepIndex > COARSEST_TESTED_STEP_INDEX) {
    throw new RangeError("finestStepIndex must be an integer no coarser than the coarsest step");
  }

  const widthMultiple = widthLetterMultiple(input.format);
  const heightMultiple = heightLetterMultiple(input.format);
  const stepIndices: number[] = [];
  let finestDrawable = false;
  let coarsestFits = false;

  for (
    let stepIndex = finestStepIndex;
    stepIndex <= COARSEST_TESTED_STEP_INDEX;
    stepIndex += 1
  ) {
    const logMar = stepIndex / 10;
    const drawable = canRenderLogMar(logMar, input.distanceMm, input.pixelPitchMm);
    const letterHeightCssPx =
      letterHeightMmForLogMar(logMar, input.distanceMm) * input.cssPxPerMm;
    const fits = levelFitsViewport(
      letterHeightCssPx,
      widthMultiple,
      heightMultiple,
      input.viewportWidthCssPx,
      input.viewportHeightCssPx,
    );

    if (stepIndex === finestStepIndex) {
      finestDrawable = drawable;
    }
    if (stepIndex === COARSEST_TESTED_STEP_INDEX) {
      coarsestFits = fits;
    }
    if (drawable && fits) {
      stepIndices.push(stepIndex);
    }
  }

  const finestLimitedBy: LevelLimit = stepIndices.includes(finestStepIndex)
    ? "requested-bound"
    : finestDrawable
      ? "viewport-size"
      : "screen-resolution";

  const coarsestLimitedBy: LevelLimit = stepIndices.includes(COARSEST_TESTED_STEP_INDEX)
    ? "requested-bound"
    : coarsestFits
      ? "screen-resolution"
      : "viewport-size";

  return { stepIndices, finestLimitedBy, coarsestLimitedBy };
}

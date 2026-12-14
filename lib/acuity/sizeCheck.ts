/**
 * Staff letter size check. Pure numbers and strings in, strings out
 * (AGENTS.md rule 1). Letter sizes come only from logmar.ts; the label
 * geometry is text for comparison and never feeds the canvas.
 */

import { pixelPitchMm } from "../calibration/pxPerMm";
import { ARCMIN_TAN, letterHeightMmForLogMar, strokeWidthMmForLogMar } from "./logmar";
import { LANDOLT_CROWDED_SIZE_MULTIPLE, landoltSizesMm, type LandoltSizesMm } from "./landoltShape";
import { customerLabelForStep } from "./resultLabel";
import { landoltLabelForStep } from "./landoltLabel";
import { C_FINEST_STEP_INDEX } from "./landoltStaircase";
import { COARSEST_TESTED_STEP_INDEX, FINEST_TESTED_STEP_INDEX, type LevelLimit } from "./testLevels";
import type { LandoltBarsMeasurement, LandoltCMeasurement, PixelAlignment } from "./landoltMeasure";

export const SIZE_CHECK_VERSION = "size-check-1";

export const SIZE_CHECK_DISTANCES_MM = [2000, 3000] as const;
export type SizeCheckDistanceMm = 2000 | 3000;

/** Step shown first when it is drawable: 6/60. */
export const SIZE_CHECK_DEFAULT_STEP_INDEX = 10;

/** H and Z are drawn in the flanked triplet; landolt is one Landolt C, gap right. */
export type SizeCheckLetter = "H" | "Z" | "landolt";

export const SIZE_CHECK_LETTER_LABELS: Readonly<Record<SizeCheckLetter, string>> = {
  H: "H",
  Z: "Z",
  landolt: "Landolt C",
};

const SIZE_CHECK_LETTER_INTRO =
  "Shows one test size at a time, drawn exactly as in the test. Measure the middle letter with a ruler held flat against the screen.";
const SIZE_CHECK_LANDOLT_INTRO = "Measure the C: its outer diameter, ring width and gap.";

/** The intro line above the size check: the H and Z wording is unchanged, the C has its own. */
export function sizeCheckIntro(letter: SizeCheckLetter): string {
  return letter === "landolt" ? SIZE_CHECK_LANDOLT_INTRO : SIZE_CHECK_LETTER_INTRO;
}

/** The C test draws one C alone, so it uses the single fit; the letters use the triplet. */
export function sizeCheckFormat(letter: SizeCheckLetter): "single" | "flanked-triplet" {
  return letter === "landolt" ? "single" : "flanked-triplet";
}

/** Ring outer diameter = letter height; ring width = gap width = stroke. */
export function sizeCheckRingValues(values: SizeValues, distanceMm: SizeCheckDistanceMm): LandoltSizesMm {
  return landoltSizesMm(values.stepIndex, distanceMm);
}

/** Finest step offered: 6/3 for the C, 6/5 for the letters as before. */
export function sizeCheckFinestStepIndex(letter: SizeCheckLetter): number {
  return letter === "landolt" ? C_FINEST_STEP_INDEX : FINEST_TESTED_STEP_INDEX;
}

/** Size buttons, coarsest first: 10..-3 for the C, 10..-1 for the letters. */
export function sizeCheckStepIndicesDescending(letter: SizeCheckLetter): number[] {
  const finestStepIndex = sizeCheckFinestStepIndex(letter);
  return Array.from(
    { length: COARSEST_TESTED_STEP_INDEX - finestStepIndex + 1 },
    (_, offset) => COARSEST_TESTED_STEP_INDEX - offset,
  );
}

/** Label for a size button: the C labels reach 6/3; the letter labels are unchanged. */
export function sizeCheckLabelForStep(letter: SizeCheckLetter): (stepIndex: number) => string {
  return letter === "landolt" ? landoltLabelForStep : customerLabelForStep;
}

export type SizeValues = {
  stepIndex: number;
  label: string;
  logMar: number;
  heightMm: number;
  strokeMm: number;
  labelHeightMm: number;
  labelStrokeMm: number;
  otherDistanceMm: SizeCheckDistanceMm;
  otherHeightMm: number;
};

/** The number after "6/" in the customer label, e.g. 7.5 for step 1. */
export function labelDenominator(
  stepIndex: number,
  labelForStep: (stepIndex: number) => string = customerLabelForStep,
): number {
  const label = labelForStep(stepIndex);
  return Number(label.slice(label.indexOf("/") + 1));
}

export function otherSizeCheckDistanceMm(distanceMm: SizeCheckDistanceMm): SizeCheckDistanceMm {
  return distanceMm === 2000 ? 3000 : 2000;
}

export function distanceText(distanceMm: SizeCheckDistanceMm): string {
  return distanceMm === 2000 ? "2 metres" : "3 metres";
}

/**
 * Values for one size. labelForStep defaults to the letter labels; the C
 * passes sizeCheckLabelForStep("landolt") to reach 6/3.8 and 6/3.
 */
export function sizeValues(
  stepIndex: number,
  distanceMm: SizeCheckDistanceMm,
  labelForStep: (stepIndex: number) => string = customerLabelForStep,
): SizeValues {
  const label = labelForStep(stepIndex);
  const logMar = stepIndex / 10;
  const labelHeightMm =
    (distanceMm * ARCMIN_TAN * 5 * labelDenominator(stepIndex, labelForStep)) / 6;
  const otherDistanceMm = otherSizeCheckDistanceMm(distanceMm);
  return {
    stepIndex,
    label,
    logMar,
    heightMm: letterHeightMmForLogMar(logMar, distanceMm),
    strokeMm: strokeWidthMmForLogMar(logMar, distanceMm),
    labelHeightMm,
    labelStrokeMm: labelHeightMm / 5,
    otherDistanceMm,
    otherHeightMm: letterHeightMmForLogMar(logMar, otherDistanceMm),
  };
}

/**
 * The step to show: the preferred step when the test would draw it, otherwise
 * 6/60 when drawable, otherwise the coarsest drawable step. Null when none fit.
 */
export function sizeCheckStep(
  preferredStepIndex: number | null,
  drawableStepIndices: readonly number[],
): number | null {
  if (preferredStepIndex !== null && drawableStepIndices.includes(preferredStepIndex)) {
    return preferredStepIndex;
  }
  if (drawableStepIndices.includes(SIZE_CHECK_DEFAULT_STEP_INDEX)) {
    return SIZE_CHECK_DEFAULT_STEP_INDEX;
  }
  if (drawableStepIndices.length === 0) {
    return null;
  }
  return Math.max(...drawableStepIndices);
}

/**
 * Landolt C only: the line shown when turning the bars on moved the size,
 * because the asked size no longer fits with bars. Null when nothing moved.
 */
export function barsSwitchNotice(input: {
  askedStepIndex: number | null;
  shownStepIndex: number | null;
  showBars: boolean;
  labelForStep: (stepIndex: number) => string;
}): string | null {
  const { askedStepIndex, shownStepIndex } = input;
  if (!input.showBars || askedStepIndex === null || shownStepIndex === null) {
    return null;
  }
  if (askedStepIndex === shownStepIndex) {
    return null;
  }
  return `${input.labelForStep(askedStepIndex)} doesn\u2019t fit with bars, so ${input.labelForStep(
    shownStepIndex,
  )} is shown.`;
}

/**
 * Landolt C only: the drawing height to reserve, the same with bars on or off,
 * so the switch never moves the page. The larger of the largest C drawable
 * alone and the largest crowded target (9/5 of its C). Null means none fits.
 */
export function landoltReservedTargetCssPx(input: {
  largestIsolatedLetterCssPx: number | null;
  largestCrowdedLetterCssPx: number | null;
}): number {
  return Math.max(
    input.largestIsolatedLetterCssPx ?? 0,
    (input.largestCrowdedLetterCssPx ?? 0) * LANDOLT_CROWDED_SIZE_MULTIPLE,
  );
}

export const SCREEN_RESOLUTION_NOTE =
  "The smallest sizes are greyed out because this screen\u2019s pixels are too large to draw them sharply. A bigger window won\u2019t help. A screen with finer pixels, or a longer test distance, will.";

/** Landolt C only: the fine end is limited by the screen's pixels, not the window. */
export function showsScreenResolutionNote(
  letter: SizeCheckLetter,
  finestLimitedBy: LevelLimit | null,
): boolean {
  return letter === "landolt" && finestLimitedBy === "screen-resolution";
}

/** White space above the arrow and below the letters, so a ruler can find the letter edge. */
export const SIZE_CHECK_AREA_MARGIN_CSS_PX = 32;

/**
 * Height of the white area at this letter height: the letters plus the arrow
 * and the gap above them, each clamp(12, letter, 40) CSS px, plus the margin
 * above and below. The clamp must stay equal to clampArrowCssPx in TripletCanvas.tsx.
 */
export function sizeCheckAreaHeightCssPx(largestLetterCssPx: number): number {
  return (
    largestLetterCssPx +
    2 * Math.min(40, Math.max(12, largestLetterCssPx)) +
    2 * SIZE_CHECK_AREA_MARGIN_CSS_PX
  );
}

export function formatMm(value: number): string {
  return `${value.toFixed(2)} mm`;
}

export function formatLogMar(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) {
    return "0.00";
  }
  return rounded.toFixed(2);
}

export function drawnMm(
  inkHeightDevicePx: number,
  cssPxPerMm: number,
  devicePixelRatio: number,
): number {
  return inkHeightDevicePx / (cssPxPerMm * devicePixelRatio);
}

/** Half a screen pixel for canvas rounding plus one for the anti-aliased top and bottom edges. */
export function roundingAllowanceMm(cssPxPerMm: number, devicePixelRatio: number): number {
  return 1.5 / (cssPxPerMm * devicePixelRatio);
}

/** A click this soon after a touch or pen pointerdown counts as that touch or pen. */
export const IGNORE_CLICK_AFTER_POINTER_DOWN_MS = 1000;

function isTouchOrPen(pointerType: string): boolean {
  return pointerType === "touch" || pointerType === "pen";
}

/**
 * Whether to stop a pointer or click event while touches are ignored. An empty
 * or missing pointer type (keyboard, or a browser that gives none) falls back
 * to the last pointerdown, so keyboard activation with no recent touch passes.
 */
export function shouldIgnorePointer(input: {
  ignoring: boolean;
  eventPointerType: string | null;
  lastPointerType: string | null;
  msSinceLastPointerDown: number | null;
}): boolean {
  if (!input.ignoring) {
    return false;
  }
  if (input.eventPointerType !== null && input.eventPointerType !== "") {
    return isTouchOrPen(input.eventPointerType);
  }
  return (
    input.lastPointerType !== null &&
    isTouchOrPen(input.lastPointerType) &&
    input.msSinceLastPointerDown !== null &&
    input.msSinceLastPointerDown < IGNORE_CLICK_AFTER_POINTER_DOWN_MS
  );
}

/** "273 screen pixels, about 43.58 mm". */
export function drawnValueText(
  drawnDevicePx: number,
  cssPxPerMm: number,
  devicePixelRatio: number,
): string {
  return `${drawnDevicePx} screen pixels, about ${formatMm(
    drawnMm(drawnDevicePx, cssPxPerMm, devicePixelRatio),
  )}`;
}

/** "0.160 mm, so the drawn letter can differ by up to 0.08 mm". */
export function screenPixelSizeText(cssPxPerMm: number, devicePixelRatio: number): string {
  const pitchMm = pixelPitchMm(cssPxPerMm, devicePixelRatio);
  return `${pitchMm.toFixed(3)} mm, so the drawn letter can differ by up to ${formatMm(
    roundingAllowanceMm(cssPxPerMm, devicePixelRatio),
  )}`;
}

export function labelGeometryText(values: SizeValues): string {
  return `height ${formatMm(values.labelHeightMm)}, stroke ${formatMm(values.labelStrokeMm)}`;
}

function ringLines(
  letter: SizeCheckLetter,
  values: SizeValues,
  distanceMm: SizeCheckDistanceMm,
): string[] {
  if (letter !== "landolt") {
    return [];
  }
  const ring = sizeCheckRingValues(values, distanceMm);
  return [
    `Ring outer diameter: ${formatMm(ring.outerDiameterMm)}`,
    `Ring width: ${formatMm(ring.ringWidthMm)}`,
    `Gap width: ${formatMm(ring.gapWidthMm)}`,
  ];
}

/** Plain-text block for staff to paste. Lines joined with "\n", no trailing newline. */
export function sizeCheckCopyText(input: {
  values: SizeValues;
  distanceMm: SizeCheckDistanceMm;
  letter: SizeCheckLetter;
  drawnDevicePx: number | null;
  cssPxPerMm: number;
  devicePixelRatio: number;
  dateIso: string;
  userAgent: string;
}): string {
  const { values } = input;
  const drawnLine =
    input.drawnDevicePx === null
      ? "Drawn on this screen: not measured"
      : `Drawn on this screen: ${drawnValueText(
          input.drawnDevicePx,
          input.cssPxPerMm,
          input.devicePixelRatio,
        )}`;
  const lines = [
    `Letter size check (${SIZE_CHECK_VERSION})`,
    `Date: ${input.dateIso}`,
    `Browser: ${input.userAgent}`,
    `Distance: ${distanceText(input.distanceMm)}`,
    `Letter: ${SIZE_CHECK_LETTER_LABELS[input.letter]}`,
    `Size: ${values.label}, logMAR ${formatLogMar(values.logMar)}`,
    `Expected letter height: ${formatMm(values.heightMm)}`,
    `Expected stroke width: ${formatMm(values.strokeMm)}`,
    ...ringLines(input.letter, values, input.distanceMm),
    `From the rounded label: ${labelGeometryText(values)}`,
    drawnLine,
    `Screen pixel size: ${screenPixelSizeText(input.cssPxPerMm, input.devicePixelRatio)}`,
    `At ${distanceText(values.otherDistanceMm)} this size is ${formatMm(values.otherHeightMm)}`,
    `Screen set up: ${input.cssPxPerMm.toFixed(4)} CSS px per mm, pixel ratio ${String(
      input.devicePixelRatio,
    )}`,
  ];
  return lines.join("\n");
}

/* ----- Landolt C: drawn on this screen, measured from the canvas pixels ----- */

export const DRAWN_SECTION_HEADING = "Measured from the screen pixels";
export const DRAWN_TABLE_COLUMNS = ["Asked for", "Drawn", "Difference"] as const;
export const MAGNIFIED_CAPTION = "Each square is one screen pixel. Red marks the size asked for.";
export const MAGNIFIED_ACTUAL_SIZE_CAPTION = "Shown at actual size. Red marks the size asked for.";

/** At one screen pixel per drawn pixel the view is not magnified, so it says so. */
export function magnifiedCaption(squareDevicePx: number): string {
  return squareDevicePx === 1 ? MAGNIFIED_ACTUAL_SIZE_CAPTION : MAGNIFIED_CAPTION;
}
export const DRAWN_FROM_PIXELS_NOTE =
  "Values come from the pixels this browser drew. The physical size on the screen is still checked with the ruler or card.";

/** Longest side of the magnified view, in screen pixels. */
export const MAGNIFIED_TARGET_DEVICE_PX = 320;

/** Screen pixels per drawn pixel in the magnified view. */
export function magnifiedPixelSize(sideDevicePx: number): number {
  return Math.max(1, Math.floor(MAGNIFIED_TARGET_DEVICE_PX / sideDevicePx));
}

/** Grid lines between magnified pixels only when each is at least this big. */
export const MAGNIFIED_GRID_MIN_DEVICE_PX = 6;

/** Empty squares kept on every side, so the red outline is never cut off at the canvas edge. */
export const MAGNIFIED_MARGIN_SQUARES = 2;

/**
 * Side of the magnified canvas in screen pixels: the drawn pixels or the red
 * outline, whichever reaches further, rounded up to whole squares, plus the
 * margin on both sides, times the square size.
 */
export function magnifiedCanvasSideDevicePx(input: {
  sideDevicePx: number;
  outlineOriginDevicePx: number;
  outlineSideDevicePx: number;
  squareDevicePx: number;
}): number {
  const reachDevicePx = Math.max(
    input.sideDevicePx,
    input.outlineOriginDevicePx + input.outlineSideDevicePx,
  );
  return (Math.ceil(reachDevicePx) + 2 * MAGNIFIED_MARGIN_SQUARES) * input.squareDevicePx;
}

export const LANDOLT_DRAWN_TERMS = [
  "C height (partly filled pixels counted)",
  "Ring width, left side",
  "Ring width, top",
  "Gap",
] as const;
export const LANDOLT_BAR_DRAWN_TERMS = ["Bar thickness, top bar", "Gap from C to top bar"] as const;

export type DrawnRow = {
  term: string;
  askedDevicePx: number;
  /** From the canvas pixels; null where that line held no ink. */
  drawnDevicePx: number | null;
};

/**
 * Asked for: C height = letterHeightMm x cssPxPerMm x dpr, every other row a
 * fifth of it. Drawn: only from the measurements passed in.
 */
export function landoltDrawnRows(input: {
  letterHeightMm: number;
  cssPxPerMm: number;
  devicePixelRatio: number;
  c: LandoltCMeasurement;
  bars: LandoltBarsMeasurement | null;
}): DrawnRow[] {
  const askedHeightDevicePx = input.letterHeightMm * input.cssPxPerMm * input.devicePixelRatio;
  const askedStrokeDevicePx = askedHeightDevicePx / 5;
  const rows: DrawnRow[] = [
    { term: LANDOLT_DRAWN_TERMS[0], askedDevicePx: askedHeightDevicePx, drawnDevicePx: input.c.heightDevicePx },
    { term: LANDOLT_DRAWN_TERMS[1], askedDevicePx: askedStrokeDevicePx, drawnDevicePx: input.c.ringLeftDevicePx },
    { term: LANDOLT_DRAWN_TERMS[2], askedDevicePx: askedStrokeDevicePx, drawnDevicePx: input.c.ringTopDevicePx },
    { term: LANDOLT_DRAWN_TERMS[3], askedDevicePx: askedStrokeDevicePx, drawnDevicePx: input.c.gapDevicePx },
  ];
  if (input.bars !== null) {
    rows.push(
      {
        term: LANDOLT_BAR_DRAWN_TERMS[0],
        askedDevicePx: askedStrokeDevicePx,
        drawnDevicePx: input.bars.barTopThicknessDevicePx,
      },
      {
        term: LANDOLT_BAR_DRAWN_TERMS[1],
        askedDevicePx: askedStrokeDevicePx,
        drawnDevicePx: input.bars.cToBarGapDevicePx,
      },
    );
  }
  return rows;
}

export const DRAWN_NO_INK = "No ink on this line";
export const DIFFERENCE_NO_READING = "No reading";

/** The Drawn cell: the measured value, or why there is none. */
export function drawnCellText(row: DrawnRow, cssPxPerMm: number, devicePixelRatio: number): string {
  return row.drawnDevicePx === null
    ? DRAWN_NO_INK
    : devicePxMmText(row.drawnDevicePx, cssPxPerMm, devicePixelRatio);
}

/** The Difference cell: drawn minus asked, or no reading when nothing was drawn on that line. */
export function differenceCellText(row: DrawnRow): string {
  return row.drawnDevicePx === null
    ? DIFFERENCE_NO_READING
    : differenceText(row.drawnDevicePx, row.askedDevicePx);
}

/** "11.42 px (1.63 mm)". */
export function devicePxMmText(
  valueDevicePx: number,
  cssPxPerMm: number,
  devicePixelRatio: number,
): string {
  return `${valueDevicePx.toFixed(2)} px (${formatMm(
    drawnMm(valueDevicePx, cssPxPerMm, devicePixelRatio),
  )})`;
}

function signedFixed(value: number, decimals: number): string {
  const rounded = Number(value.toFixed(decimals));
  if (rounded === 0) {
    return `+${(0).toFixed(decimals)}`;
  }
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(decimals)}`;
}

/** Drawn minus asked: "+0.31 px (+2.7%)". */
export function differenceText(drawnDevicePx: number, askedDevicePx: number): string {
  const differenceDevicePx = drawnDevicePx - askedDevicePx;
  const percent = (differenceDevicePx / askedDevicePx) * 100;
  return `${signedFixed(differenceDevicePx, 2)} px (${signedFixed(percent, 1)}%)`;
}

export function partialEdgeLine(partialEdgePixels: number): string {
  return `Partly filled edge pixels: ${partialEdgePixels}. Edge pixels that are only partly filled are counted by how full they are.`;
}

export function farEdgeLine(farEdgeFraction: number): string {
  return `The far edge of the C falls ${farEdgeFraction.toFixed(2)} of the way into a pixel.`;
}

export function backingScaleLine(backingScale: number): string {
  return `Canvas pixels per screen pixel: ${backingScale.toFixed(3)}.`;
}

export function gridOffsetLine(gridOffsetXDevicePx: number, gridOffsetYDevicePx: number): string {
  return `Canvas offset from the pixel grid, at the current scroll position: ${gridOffsetXDevicePx.toFixed(2)}, ${gridOffsetYDevicePx.toFixed(2)} px.`;
}

/** The four pixel lines under the measured table, in screen order. */
export function landoltPixelLines(c: LandoltCMeasurement, alignment: PixelAlignment): string[] {
  return [
    partialEdgeLine(c.partialEdgePixels),
    farEdgeLine(alignment.farEdgeFraction),
    backingScaleLine(alignment.backingScale),
    gridOffsetLine(alignment.gridOffsetXDevicePx, alignment.gridOffsetYDevicePx),
  ];
}

/** The measured section as text, in the on-screen wording: heading, one line per row, then the pixel lines. */
export function landoltMeasuredCopyLines(input: {
  rows: readonly DrawnRow[];
  pixelLines: readonly string[];
  cssPxPerMm: number;
  devicePixelRatio: number;
}): string[] {
  const [askedHeading, drawnHeading, differenceHeading] = DRAWN_TABLE_COLUMNS;
  return [
    DRAWN_SECTION_HEADING,
    ...input.rows.map(
      (row) =>
        `${row.term}: ${askedHeading} ${devicePxMmText(
          row.askedDevicePx,
          input.cssPxPerMm,
          input.devicePixelRatio,
        )}; ${drawnHeading} ${drawnCellText(
          row,
          input.cssPxPerMm,
          input.devicePixelRatio,
        )}; ${differenceHeading} ${differenceCellText(row)}`,
    ),
    ...input.pixelLines,
  ];
}

/**
 * The copy text with the measured section appended: Landolt C only, and only
 * once there is something measured. The letter copy text is returned as it is.
 */
export function withLandoltMeasured(
  copyText: string,
  letter: SizeCheckLetter,
  measuredLines: readonly string[] | null,
): string {
  if (letter !== "landolt" || measuredLines === null || measuredLines.length === 0 || copyText === "") {
    return copyText;
  }
  return [copyText, ...measuredLines].join("\n");
}

/** Keeps the stored canvas position when it has not moved, so a scroll frame with no change re-renders nothing. */
export function keepRectIfUnchanged<T extends { key: string; leftCssPx: number; topCssPx: number }>(
  previous: T | null,
  next: T,
): T {
  return previous !== null &&
    previous.key === next.key &&
    previous.leftCssPx === next.leftCssPx &&
    previous.topCssPx === next.topCssPx
    ? previous
    : next;
}

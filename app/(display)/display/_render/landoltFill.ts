import type { LandoltDirection } from "@/lib/acuity/landoltStaircase";
import {
  LANDOLT_BOX_UNITS,
  LANDOLT_CROWDED_C_OFFSET_UNITS,
  LANDOLT_CROWDED_SIZE_MULTIPLE,
  landoltCrowdedBars,
  traceLandoltPath,
} from "@/lib/acuity/landoltShape";
import { measureInkBounds, type InkBounds } from "@/lib/acuity/measure";

/** Ink colour of the C and of its bars. */
export const LANDOLT_INK_COLOUR = "#000000";
/** Chart background, filled behind the ink after it is measured. */
export const LANDOLT_BACKGROUND_COLOUR = "#ffffff";

/**
 * The part of CanvasRenderingContext2D the C and its bars need. A real
 * context satisfies it; so does a recorder in a unit test.
 */
export type LandoltDrawContext = {
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalCompositeOperation: GlobalCompositeOperation;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  save(): void;
  restore(): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void;
  closePath(): void;
  fill(fillRule?: CanvasFillRule): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): { data: Uint8ClampedArray };
};

/**
 * Fills one Landolt C in a sizeCssPx square at the origin, black, with the
 * same device-pixel transform as strokeLetterAt: setTransform(dpr), then
 * scale by sizeCssPx / 5 so the 0 to 5 unit box maps to the letter height.
 * Filled, not stroked: the outline already holds the ring width and the gap.
 */
export function fillLandoltAt(
  ctx: LandoltDrawContext,
  direction: LandoltDirection,
  dpr: number,
  sizeCssPx: number,
  originXCssPx: number,
  originYCssPx: number,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(originXCssPx, originYCssPx);
  const unitScale = sizeCssPx / LANDOLT_BOX_UNITS;
  ctx.scale(unitScale, unitScale);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, LANDOLT_BOX_UNITS, LANDOLT_BOX_UNITS);
  ctx.clip();
  traceLandoltPath(ctx, direction);
  ctx.fillStyle = LANDOLT_INK_COLOUR;
  ctx.fill("nonzero");
  ctx.restore();
}

/** Side of the whole drawn target in CSS px: the C alone, or the C inside its bars (9/5). */
export function landoltTargetSideCssPx(letterHeightCssPx: number, crowded: boolean): number {
  return crowded ? letterHeightCssPx * LANDOLT_CROWDED_SIZE_MULTIPLE : letterHeightCssPx;
}

/** Where the C's own box starts inside the target, on both axes: 0 alone, 2/5 of the C crowded. */
export function landoltCOffsetCssPx(letterHeightCssPx: number, crowded: boolean): number {
  // Same arithmetic as before this helper existed (offset units x stroke), so the C lands on the same pixels.
  return crowded ? LANDOLT_CROWDED_C_OFFSET_UNITS * (letterHeightCssPx / LANDOLT_BOX_UNITS) : 0;
}

/** Backing store side: the only rounding, the same rule for the C alone and the crowded C. */
export function landoltCanvasSideDevicePx(targetSideCssPx: number, dpr: number): number {
  return Math.max(1, Math.round(targetSideCssPx * dpr));
}

/** Which pixels a read-back holds: the C alone, or the whole target before the white fill. */
export type LandoltReadBackStage = "c" | "target";

/**
 * Optional read-back for the size check page: the alpha channel, one value
 * per pixel, copied. The test page passes none.
 */
export type LandoltReadBack = (
  stage: LandoltReadBackStage,
  alpha: Uint8ClampedArray,
  widthDevicePx: number,
  heightDevicePx: number,
) => void;

/** Copies the alpha channel out of RGBA data, one value per pixel. */
export function alphaChannelOf(rgba: Uint8ClampedArray, pixelCount: number): Uint8ClampedArray {
  const alpha = new Uint8ClampedArray(pixelCount);
  for (let index = 0; index < pixelCount; index += 1) {
    alpha[index] = rgba[index * 4 + 3] ?? 0;
  }
  return alpha;
}

/**
 * Draws one C, alone or crowded, on a canvas whose backing store is already
 * sideDevicePx square, and returns the C's ink bounds.
 *
 * Order matters and is fixed:
 * 1. clear to transparent and fill the C, at its exact fractional size,
 *    offset by 2/5 of its size on both axes when crowded;
 * 2. read the pixels and measure the ink, so the bounds are the C alone;
 * 3. only then fill the four bars, in the C's colour (crowded only);
 * 4. fill the white background behind everything (destination-over).
 *
 * With onReadBack, stage "c" gets the pixels read in step 2 and stage
 * "target" the pixels after step 3 (for the C alone, the same pixels).
 * Without it, nothing extra is read.
 */
export function drawLandoltTarget(
  ctx: LandoltDrawContext,
  input: {
    direction: LandoltDirection;
    dpr: number;
    letterHeightCssPx: number;
    crowded: boolean;
    sideDevicePx: number;
    onReadBack?: LandoltReadBack;
  },
): InkBounds | null {
  const { direction, dpr, letterHeightCssPx, crowded, sideDevicePx, onReadBack } = input;
  const strokeCssPx = letterHeightCssPx / LANDOLT_BOX_UNITS;
  const cOffsetCssPx = landoltCOffsetCssPx(letterHeightCssPx, crowded);

  // Transparent clear so alpha marks ink only for measurement.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, sideDevicePx, sideDevicePx);
  fillLandoltAt(ctx, direction, dpr, letterHeightCssPx, cOffsetCssPx, cOffsetCssPx);

  const image = ctx.getImageData(0, 0, sideDevicePx, sideDevicePx);
  const inkBounds = measureInkBounds(image.data, sideDevicePx, sideDevicePx);
  const pixelCount = sideDevicePx * sideDevicePx;
  const cAlpha = onReadBack === undefined ? null : alphaChannelOf(image.data, pixelCount);
  if (onReadBack !== undefined && cAlpha !== null) {
    onReadBack("c", cAlpha, sideDevicePx, sideDevicePx);
  }

  if (crowded) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = LANDOLT_INK_COLOUR;
    for (const bar of landoltCrowdedBars()) {
      ctx.fillRect(
        bar.xUnits * strokeCssPx,
        bar.yUnits * strokeCssPx,
        bar.widthUnits * strokeCssPx,
        bar.heightUnits * strokeCssPx,
      );
    }
  }

  if (onReadBack !== undefined && cAlpha !== null) {
    const targetAlpha = crowded
      ? alphaChannelOf(ctx.getImageData(0, 0, sideDevicePx, sideDevicePx).data, pixelCount)
      : cAlpha.slice();
    onReadBack("target", targetAlpha, sideDevicePx, sideDevicePx);
  }

  // White chart background behind the ink (destination-over).
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = LANDOLT_BACKGROUND_COLOUR;
  ctx.fillRect(0, 0, sideDevicePx, sideDevicePx);
  ctx.globalCompositeOperation = "source-over";

  return inkBounds;
}

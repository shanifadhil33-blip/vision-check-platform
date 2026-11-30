import { describe, expect, it } from "vitest";
import { markerCrop } from "./crop";
import { createMarkerDetector, MARKER_CELLS_ACROSS, MOVEMENT_MARKER_ID } from "./markers";
import { singleMarkerSizeCameraPx } from "./markerSize";
import { type GreyImage, OUTWARD_SEARCH_CELL_FRACTION, refineQuad } from "./refine";
import { boxBlur3x3, greyToRgba, markerRects, renderGrey } from "./synthetic";

/**
 * The 3 m size from the hand test: marker 0 about 47 camera px across
 * (5.875 px per cell) in a 2160 x 3840 portrait frame. The new layout keeps
 * the whole one-cell quiet zone white; the worst case beyond it is a dark page
 * then the bezel, so everything right of the quiet zone is black here.
 *
 * Each frame is rendered by synthetic.ts (exact box-filter anti-aliasing plus
 * seeded noise), then blurred with a 3 x 3 box blur. Only the tracking crop
 * (3x the marker, markerCrop) is rendered, with a 2 px border so the blur at
 * its edges sees the true neighbours; pixels outside it are not read by
 * detection or refinement in the tracking path, which is what runs here:
 * js-aruco2 on the full-resolution crop, then refineQuad on the same crop.
 */

const FRAME_WIDTH_CAMERA_PX = 2160;
const FRAME_HEIGHT_CAMERA_PX = 3840;
const MARKER_SIDE_CAMERA_PX = 47;
const CELL_CAMERA_PX = MARKER_SIDE_CAMERA_PX / MARKER_CELLS_ACROSS;
const POSITIONS = 20;
const BLUR_BORDER_CAMERA_PX = 2;

/** Mulberry32 uniform [0, 1). */
function seededUniform(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The blurred crop around a marker whose top-left is at (left, top) in the frame. */
function blurredCrop(leftCameraPx: number, topCameraPx: number, seed: number): GreyImage {
  const crop = markerCrop({
    centre: {
      xCameraPx: leftCameraPx + MARKER_SIDE_CAMERA_PX / 2,
      yCameraPx: topCameraPx + MARKER_SIDE_CAMERA_PX / 2,
    },
    sizeCameraPx: MARKER_SIDE_CAMERA_PX,
    frameWidthCameraPx: FRAME_WIDTH_CAMERA_PX,
    frameHeightCameraPx: FRAME_HEIGHT_CAMERA_PX,
  })!;
  const originX = crop.leftCameraPx - BLUR_BORDER_CAMERA_PX;
  const originY = crop.topCameraPx - BLUR_BORDER_CAMERA_PX;
  const width = crop.widthCameraPx + 2 * BLUR_BORDER_CAMERA_PX;
  const height = crop.heightCameraPx + 2 * BLUR_BORDER_CAMERA_PX;
  const rects = markerRects(MOVEMENT_MARKER_ID, leftCameraPx - originX, topCameraPx - originY, CELL_CAMERA_PX);
  const darkLeft = leftCameraPx - originX + MARKER_SIDE_CAMERA_PX + CELL_CAMERA_PX;
  const blurred = boxBlur3x3(
    renderGrey({
      widthCameraPx: width,
      heightCameraPx: height,
      blackRects: [
        ...rects.blackRects,
        { leftCameraPx: darkLeft, topCameraPx: 0, rightCameraPx: Math.max(darkLeft, width), bottomCameraPx: height },
      ],
      whiteRects: rects.whiteRects,
      noiseSigmaGrey: 2,
      seed,
    }),
  );
  const values = new Float32Array(crop.widthCameraPx * crop.heightCameraPx);
  for (let row = 0; row < crop.heightCameraPx; row += 1) {
    for (let col = 0; col < crop.widthCameraPx; col += 1) {
      values[row * crop.widthCameraPx + col] =
        blurred.values[(row + BLUR_BORDER_CAMERA_PX) * width + col + BLUR_BORDER_CAMERA_PX]!;
    }
  }
  return {
    values,
    widthCameraPx: crop.widthCameraPx,
    heightCameraPx: crop.heightCameraPx,
    originXCameraPx: crop.leftCameraPx,
    originYCameraPx: crop.topCameraPx,
  };
}

type Outcome = { detected: number; refined: number; sideErrorsCameraPx: number[] };

function runPositions(outwardCellFraction: number): Outcome {
  const random = seededUniform(2026_11_30);
  const detector = createMarkerDetector();
  const outcome: Outcome = { detected: 0, refined: 0, sideErrorsCameraPx: [] };
  for (let i = 0; i < POSITIONS; i += 1) {
    const leftCameraPx = 200 + random() * (FRAME_WIDTH_CAMERA_PX - 400);
    const topCameraPx = 200 + random() * (FRAME_HEIGHT_CAMERA_PX - 400);
    const image = blurredCrop(leftCameraPx, topCameraPx, 100 + i);
    const found = detector
      .detect(greyToRgba(image), image.widthCameraPx, image.heightCameraPx, {
        scaleX: 1,
        scaleY: 1,
        originXCameraPx: image.originXCameraPx,
        originYCameraPx: image.originYCameraPx,
      })
      .find((marker) => marker.markerId === MOVEMENT_MARKER_ID);
    if (found === undefined) {
      continue;
    }
    outcome.detected += 1;
    const refined = refineQuad(image, found.rawCorners, { cellsAcross: MARKER_CELLS_ACROSS, outwardCellFraction });
    if (refined === null) {
      continue;
    }
    const sideErrorCameraPx = Math.abs(singleMarkerSizeCameraPx(refined.corners)! - MARKER_SIDE_CAMERA_PX);
    outcome.sideErrorsCameraPx.push(sideErrorCameraPx);
    // A refinement counts only when it lands within half a camera px of the true side.
    if (sideErrorCameraPx < 0.5) {
      outcome.refined += 1;
    }
  }
  return outcome;
}

function describeOutcome(label: string, outcome: Outcome): string {
  const worst = outcome.sideErrorsCameraPx.length === 0 ? Number.NaN : Math.max(...outcome.sideErrorsCameraPx);
  return `${label}: detected ${outcome.detected}/${POSITIONS}, refined within 0.5 px ${outcome.refined}/${POSITIONS}, worst side error ${worst.toFixed(3)} px`;
}

describe("refinement at the 3 m size, 3 x 3 box blur, dark beyond the one-cell quiet zone", () => {
  it("the default outward search is 0.6 of a cell", () => {
    expect(OUTWARD_SEARCH_CELL_FRACTION).toBe(0.6);
  });

  it("outward 0.6 refines at least 18 of 20 seeded positions; outward 0.3 is recorded for comparison", () => {
    const at06 = runPositions(OUTWARD_SEARCH_CELL_FRACTION);
    const at03 = runPositions(0.3);
    console.info(describeOutcome("outward 0.6", at06));
    console.info(describeOutcome("outward 0.3", at03));
    expect(at06.refined).toBeGreaterThanOrEqual(18);
  }, 60_000);
});

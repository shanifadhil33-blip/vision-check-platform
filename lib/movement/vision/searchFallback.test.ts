import { describe, expect, it } from "vitest";
import { searchImageSize } from "./crop";
import { createMarkerDetector, MARKER_CELLS_ACROSS, MOVEMENT_MARKER_ID } from "./markers";
import { singleMarkerSizeCameraPx } from "./markerSize";
import type { GreyImage } from "./refine";
import { greyToRgba, markerRects, renderGrey } from "./synthetic";

/**
 * The 3 m case from the hand test on 30 Nov: a 2160 x 3840 portrait frame
 * with the marker about 47 px across. The frame is rendered by synthetic.ts,
 * which anti-aliases with an exact box filter (each camera pixel is the
 * fraction of it the marker covers) and adds seeded Gaussian noise; it has
 * no other blur. The half-scale image is a 2 x 2 box average of that frame,
 * standing in for the browser's drawImage downscale, mapped back with the
 * same scaleX and scaleY markerCamera.ts uses.
 */

const FRAME_WIDTH_CAMERA_PX = 2160;
const FRAME_HEIGHT_CAMERA_PX = 3840;
const MARKER_SIDE_CAMERA_PX = 47;
const LEFT_CAMERA_PX = 1003.3;
const TOP_CAMERA_PX = 1797.6;

function renderFrame(): GreyImage {
  return renderGrey({
    widthCameraPx: FRAME_WIDTH_CAMERA_PX,
    heightCameraPx: FRAME_HEIGHT_CAMERA_PX,
    ...markerRects(MOVEMENT_MARKER_ID, LEFT_CAMERA_PX, TOP_CAMERA_PX, MARKER_SIDE_CAMERA_PX / MARKER_CELLS_ACROSS),
    noiseSigmaGrey: 2,
    seed: 30,
  });
}

/** 2 x 2 box average: the frame at scale 0.5. */
function halfScale(frame: GreyImage): GreyImage {
  const { widthDetectionPx, heightDetectionPx } = searchImageSize(frame.widthCameraPx, frame.heightCameraPx, 0.5);
  const values = new Float32Array(widthDetectionPx * heightDetectionPx);
  for (let row = 0; row < heightDetectionPx; row += 1) {
    for (let col = 0; col < widthDetectionPx; col += 1) {
      const at = (r: number, c: number) => frame.values[r * frame.widthCameraPx + c] ?? 255;
      values[row * widthDetectionPx + col] =
        (at(2 * row, 2 * col) + at(2 * row, 2 * col + 1) + at(2 * row + 1, 2 * col) + at(2 * row + 1, 2 * col + 1)) /
        4;
    }
  }
  return {
    values,
    widthCameraPx: widthDetectionPx,
    heightCameraPx: heightDetectionPx,
    originXCameraPx: 0,
    originYCameraPx: 0,
  };
}

/** Rough marker side in full-frame camera px, or null when marker 0 is not detected. */
function detectedSideAt(image: GreyImage): number | null {
  const found = createMarkerDetector()
    .detect(greyToRgba(image), image.widthCameraPx, image.heightCameraPx, {
      scaleX: image.widthCameraPx / FRAME_WIDTH_CAMERA_PX,
      scaleY: image.heightCameraPx / FRAME_HEIGHT_CAMERA_PX,
      originXCameraPx: 0,
      originYCameraPx: 0,
    })
    .find((marker) => marker.markerId === MOVEMENT_MARKER_ID);
  return found === undefined ? null : singleMarkerSizeCameraPx(found.rawCorners);
}

describe("whole-frame search for a 47 px marker in a 2160 x 3840 frame (3 m)", () => {
  const frame = renderFrame();

  it("the full-resolution search finds marker 0, about 47 px across", () => {
    const sideCameraPx = detectedSideAt(frame);
    expect(sideCameraPx).not.toBeNull();
    expect(Math.abs(sideCameraPx! - MARKER_SIDE_CAMERA_PX)).toBeLessThan(2);
  }, 60_000);

  it("records whether the half-scale search (23.5 px marker, about 2.9 px per cell) finds it", () => {
    const halfSideCameraPx = detectedSideAt(halfScale(frame));
    // Recorded, not required: the half-scale result is what the fallback exists for.
    console.info(
      `half-scale search: ${halfSideCameraPx === null ? "not found" : `found, side ${halfSideCameraPx.toFixed(2)} camera px`}`,
    );
    expect(halfSideCameraPx === null || Number.isFinite(halfSideCameraPx)).toBe(true);
  }, 60_000);
});

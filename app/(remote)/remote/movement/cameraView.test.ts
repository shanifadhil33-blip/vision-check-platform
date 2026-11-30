import { describe, expect, it } from "vitest";
import { CAMERA_VIEW_HEIGHT_CSS_PX, cameraViewWidthCssPx, cornerInViewCssPx, outlinePoints } from "./CameraView";
import { frameOutcome } from "./markerCamera";

const FRAME = { widthCameraPx: 2160, heightCameraPx: 3840 };
const VIEW_120 = { widthCssPx: 67.5, heightCssPx: 120 };
const SQUARE = [
  { xCameraPx: 1000, yCameraPx: 1800 },
  { xCameraPx: 1047, yCameraPx: 1800 },
  { xCameraPx: 1047, yCameraPx: 1847 },
  { xCameraPx: 1000, yCameraPx: 1847 },
];

describe("camera view size", () => {
  it("a 2160 x 3840 frame at 120 CSS px tall is 67.5 wide", () => {
    expect(cameraViewWidthCssPx(120, 2160, 3840)).toBe(67.5);
  });

  it("the view used is 96 CSS px tall, 54 wide for that frame, and the same before the first frame", () => {
    expect(CAMERA_VIEW_HEIGHT_CSS_PX).toBe(96);
    expect(cameraViewWidthCssPx(96, 2160, 3840)).toBe(54);
    expect(cameraViewWidthCssPx(96, null, null)).toBe(54);
  });
});

describe("corner mapping from camera px to the view box", () => {
  it("(1080, 1920) maps to (33.75, 60) and (0, 0) to (0, 0) in a 67.5 x 120 view of a 2160 x 3840 frame", () => {
    expect(cornerInViewCssPx({ xCameraPx: 1080, yCameraPx: 1920 }, FRAME, VIEW_120)).toEqual({
      xCssPx: 33.75,
      yCssPx: 60,
    });
    expect(cornerInViewCssPx({ xCameraPx: 0, yCameraPx: 0 }, FRAME, VIEW_120)).toEqual({ xCssPx: 0, yCssPx: 0 });
  });

  it("the far corner (2160, 3840) maps to the view's far corner", () => {
    expect(cornerInViewCssPx({ xCameraPx: 2160, yCameraPx: 3840 }, FRAME, VIEW_120)).toEqual({
      xCssPx: 67.5,
      yCssPx: 120,
    });
  });

  it("four corners give a closed polygon's points; anything less gives no outline", () => {
    // 1000 / 2160 x 67.5 = 31.25; 1800 / 3840 x 120 = 56.25; 1047 -> 32.71875; 1847 -> 57.71875.
    const points = outlinePoints(SQUARE, 2160, 3840, VIEW_120)!
      .split(" ")
      .map((pair) => pair.split(",").map(Number));
    const expected = [
      [31.25, 56.25],
      [32.71875, 56.25],
      [32.71875, 57.71875],
      [31.25, 57.71875],
    ];
    expect(points).toHaveLength(4);
    points.forEach((point, index) => {
      expect(point[0]).toBeCloseTo(expected[index]![0]!, 9);
      expect(point[1]).toBeCloseTo(expected[index]![1]!, 9);
    });
    expect(outlinePoints(null, 2160, 3840, VIEW_120)).toBeNull();
    expect(outlinePoints(SQUARE.slice(0, 3), 2160, 3840, VIEW_120)).toBeNull();
    expect(outlinePoints(SQUARE, null, null, VIEW_120)).toBeNull();
  });
});

describe("frame result corners", () => {
  const REFINED = SQUARE.map((corner) => ({ xCameraPx: corner.xCameraPx + 0.2, yCameraPx: corner.yCameraPx - 0.1 }));

  it("found and refined: the refined corners and their size", () => {
    const outcome = frameOutcome(SQUARE, REFINED);
    expect(outcome.cornersCameraPx).toBe(REFINED);
    expect(outcome.sizeCameraPx).toBeCloseTo(47, 10);
  });

  it("found but not refined: the detection's own corners, no size", () => {
    expect(frameOutcome(SQUARE, null)).toEqual({ sizeCameraPx: null, cornersCameraPx: SQUARE });
  });

  it("not found: no corners and no size", () => {
    expect(frameOutcome(null, null)).toEqual({ sizeCameraPx: null, cornersCameraPx: null });
  });
});

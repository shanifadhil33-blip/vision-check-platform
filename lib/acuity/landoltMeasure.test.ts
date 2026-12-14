import { describe, expect, it } from "vitest";
import {
  edgesAlong,
  measureLandoltBars,
  measureLandoltC,
  pixelAlignment,
  pixelIndexNearest,
} from "./landoltMeasure";
import { landoltCrowdedBars } from "./landoltShape";

/**
 * A gap-right C made of whole pixels: a square ring of the given outer side
 * and ring width, with a gap of gapDevicePx rows cut through the right side,
 * centred. Placed at (originDevicePx, originDevicePx) on a sideDevicePx square image.
 */
function pixelC(input: {
  sideDevicePx: number;
  originDevicePx: number;
  outerDevicePx: number;
  ringDevicePx: number;
  gapDevicePx: number;
}): Uint8ClampedArray {
  const { sideDevicePx, originDevicePx, outerDevicePx, ringDevicePx, gapDevicePx } = input;
  const alpha = new Uint8ClampedArray(sideDevicePx * sideDevicePx);
  const gapStart = (outerDevicePx - gapDevicePx) / 2;
  for (let y = 0; y < outerDevicePx; y += 1) {
    for (let x = 0; x < outerDevicePx; x += 1) {
      const onRing = x < ringDevicePx || x >= outerDevicePx - ringDevicePx || y < ringDevicePx || y >= outerDevicePx - ringDevicePx;
      const inGap = x >= outerDevicePx - ringDevicePx && y >= gapStart && y < gapStart + gapDevicePx;
      if (onRing && !inGap) {
        alpha[(originDevicePx + y) * sideDevicePx + originDevicePx + x] = 255;
      }
    }
  }
  return alpha;
}

const C15 = { sideDevicePx: 15, originDevicePx: 0, outerDevicePx: 15, ringDevicePx: 3, gapDevicePx: 3 };
const C15_LAYOUT = { centreXDevicePx: 7.5, centreYDevicePx: 7.5, outerDiameterDevicePx: 15 };

describe("edgesAlong", () => {
  it("M1: one run with sub-pixel edges from partly filled end pixels", () => {
    const runs = edgesAlong([0, 128, 255, 255, 64, 0]);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run?.startEdgeDevicePx).toBeCloseTo(1.498, 3);
    expect(run?.endEdgeDevicePx).toBeCloseTo(4.251, 3);
    expect(run?.widthDevicePx).toBeCloseTo(2.753, 3);
    expect(run?.partialEndPixels).toBe(2);
  });

  it("M2: two runs of whole pixels, widths 2 and 1, no partly filled ends", () => {
    const runs = edgesAlong([255, 255, 0, 0, 255]);
    expect(runs.map((run) => run.widthDevicePx)).toEqual([2, 1]);
    expect(runs.map((run) => run.partialEndPixels)).toEqual([0, 0]);
    expect(runs.map((run) => [run.startEdgeDevicePx, run.endEdgeDevicePx])).toEqual([
      [0, 2],
      [4, 5],
    ]);
  });

  it("counts a one-pixel partly filled run once", () => {
    const runs = edgesAlong([0, 100, 0]);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.partialEndPixels).toBe(1);
  });

  it("returns no runs for a line with no ink", () => {
    expect(edgesAlong([0, 0, 0])).toEqual([]);
  });
});

describe("pixelIndexNearest", () => {
  it("picks the pixel whose centre is nearest, kept inside the image", () => {
    expect(pixelIndexNearest(7.5, 15)).toBe(7);
    expect(pixelIndexNearest(13.5, 15)).toBe(13);
    expect(pixelIndexNearest(99, 15)).toBe(14);
    expect(pixelIndexNearest(-3, 15)).toBe(0);
  });
});

describe("measureLandoltC", () => {
  it("M3: whole-pixel C of 15 with ring 3 and gap 3 measures 15, 3, 3, 3 and no partly filled edges", () => {
    expect(measureLandoltC(pixelC(C15), 15, 15, C15_LAYOUT)).toEqual({
      heightDevicePx: 15,
      ringLeftDevicePx: 3,
      ringTopDevicePx: 3,
      gapDevicePx: 3,
      partialEdgePixels: 0,
    });
  });

  it("M4: half-filled first and last ink pixels of the centre column shorten the height to 14.004", () => {
    const alpha = pixelC(C15);
    alpha[0 * 15 + 7] = 128;
    alpha[14 * 15 + 7] = 128;
    const result = measureLandoltC(alpha, 15, 15, C15_LAYOUT);
    expect(result.heightDevicePx).toBeCloseTo(15 - 2 * (1 - 128 / 255), 3);
    expect(result.heightDevicePx).toBeCloseTo(14.004, 3);
    expect(result.partialEdgePixels).toBe(2);
    expect(result.ringLeftDevicePx).toBe(3);
    expect(result.gapDevicePx).toBe(3);
  });

  it("reads the gap as 0 when ink crosses the centre on the gap column", () => {
    const alpha = pixelC({ ...C15, gapDevicePx: 0 });
    expect(measureLandoltC(alpha, 15, 15, C15_LAYOUT).gapDevicePx).toBe(0);
  });

  it("gives null for every line with no ink", () => {
    const result = measureLandoltC(new Uint8ClampedArray(15 * 15), 15, 15, C15_LAYOUT);
    expect(result).toEqual({
      heightDevicePx: null,
      ringLeftDevicePx: null,
      ringTopDevicePx: null,
      gapDevicePx: null,
      partialEdgePixels: 0,
    });
  });

  it("refuses an alpha array that does not hold one value per pixel", () => {
    expect(() => measureLandoltC(new Uint8ClampedArray(10), 15, 15, C15_LAYOUT)).toThrow(RangeError);
  });
});

describe("measureLandoltBars", () => {
  it("M5: 27 x 27 crowded target at stroke 3 has a 3 px top bar and 3 px from C to bar", () => {
    const strokeDevicePx = 3;
    const sideDevicePx = 27;
    const alpha = pixelC({ sideDevicePx, originDevicePx: 2 * strokeDevicePx, outerDevicePx: 15, ringDevicePx: 3, gapDevicePx: 3 });
    for (const bar of landoltCrowdedBars()) {
      for (let y = bar.yUnits * strokeDevicePx; y < (bar.yUnits + bar.heightUnits) * strokeDevicePx; y += 1) {
        for (let x = bar.xUnits * strokeDevicePx; x < (bar.xUnits + bar.widthUnits) * strokeDevicePx; x += 1) {
          alpha[y * sideDevicePx + x] = 255;
        }
      }
    }
    expect(measureLandoltBars(alpha, sideDevicePx, sideDevicePx, { centreXDevicePx: 13.5 })).toEqual({
      barTopThicknessDevicePx: 3,
      cToBarGapDevicePx: 3,
    });
  });

  it("gives null for the gap when only one run is on the column (no bars drawn)", () => {
    const alpha = new Uint8ClampedArray(9);
    alpha[1] = 255;
    expect(measureLandoltBars(alpha, 3, 3, { centreXDevicePx: 1.5 })).toEqual({
      barTopThicknessDevicePx: 1,
      cToBarGapDevicePx: null,
    });
  });
});

describe("pixelAlignment", () => {
  it("M6: 10.3 CSS px at 1.25 on a 13 px store, placed at 100.5, 37.2", () => {
    const result = pixelAlignment({
      requestedSideCssPx: 10.3,
      letterHeightCssPx: 10.3,
      cOffsetCssPx: 0,
      devicePixelRatio: 1.25,
      backingSideDevicePx: 13,
      leftCssPx: 100.5,
      topCssPx: 37.2,
    });
    expect(result.farEdgeFraction).toBeCloseTo(0.875, 9);
    expect(result.backingScale).toBe(1.01);
    expect(result.gridOffsetXDevicePx).toBe(0.63);
    expect(result.gridOffsetYDevicePx).toBe(0.5);
  });

  it("a whole-pixel canvas on the grid has no offsets and a scale of 1", () => {
    expect(
      pixelAlignment({
        requestedSideCssPx: 50,
        letterHeightCssPx: 50,
        cOffsetCssPx: 0,
        devicePixelRatio: 2,
        backingSideDevicePx: 100,
        leftCssPx: 10,
        topCssPx: 20,
      }),
    ).toEqual({ farEdgeFraction: 0, backingScale: 1, gridOffsetXDevicePx: 0, gridOffsetYDevicePx: 0 });
  });

  it("L1: with bars the far edge is the C's own: letter 10 CSS px, offset 4 CSS px, dpr 1.25 gives 0.5", () => {
    const result = pixelAlignment({
      requestedSideCssPx: 18,
      letterHeightCssPx: 10,
      cOffsetCssPx: 4,
      devicePixelRatio: 1.25,
      backingSideDevicePx: 23,
      leftCssPx: 0,
      topCssPx: 0,
    });
    // (4 + 10) x 1.25 = 17.5
    expect(result.farEdgeFraction).toBeCloseTo(0.5, 9);
  });

  it("L1: the C's far edge, not the outer bar's, where the two fall at different points in a pixel", () => {
    // Letter 10.3, bars on: C far edge (4.12 + 10.3) x 1.25 = 18.025; the whole target, 18.54 x 1.25 = 23.175.
    const result = pixelAlignment({
      requestedSideCssPx: 18.54,
      letterHeightCssPx: 10.3,
      cOffsetCssPx: 4.12,
      devicePixelRatio: 1.25,
      backingSideDevicePx: 23,
      leftCssPx: 0,
      topCssPx: 0,
    });
    expect(result.farEdgeFraction).toBeCloseTo(0.025, 9);
    // The backing scale still compares the store with the whole target.
    expect(result.backingScale).toBe(Math.round((23 / 23.175) * 1000) / 1000);
  });
});

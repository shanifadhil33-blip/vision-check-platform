import { describe, expect, it } from "vitest";
import {
  backingScaleLine,
  devicePxMmText,
  differenceText,
  farEdgeLine,
  gridOffsetLine,
  landoltDrawnRows,
  magnifiedPixelSize,
  partialEdgeLine,
  sizeCheckLabelForStep,
  sizeCheckStepIndicesDescending,
  sizeValues,
} from "./sizeCheck";
import { landoltTestFormat } from "./landoltRun";

const C = { heightDevicePx: 15.2, ringLeftDevicePx: 3.1, ringTopDevicePx: 2.9, gapDevicePx: 3.05, partialEdgePixels: 4 };

describe("size list (M7)", () => {
  it("Landolt C lists 10 down to -3, ending 6/3.8 and 6/3", () => {
    const steps = sizeCheckStepIndicesDescending("landolt");
    expect(steps).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, -1, -2, -3]);
    const labels = steps.map(sizeCheckLabelForStep("landolt"));
    expect(labels.slice(-2)).toEqual(["6/3.8", "6/3"]);
    expect(labels[0]).toBe("6/60");
  });

  it("letters still list 10 down to -1, ending 6/5", () => {
    for (const letter of ["H", "Z"] as const) {
      const steps = sizeCheckStepIndicesDescending(letter);
      expect(steps).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, -1]);
      expect(steps.map(sizeCheckLabelForStep(letter)).at(-1)).toBe("6/5");
    }
  });

  it("letter labels still refuse 6/3.8", () => {
    expect(() => sizeCheckLabelForStep("H")(-2)).toThrow();
  });

  it("sizeValues reaches 6/3 with the C labels and keeps the letter default", () => {
    expect(sizeValues(-3, 3000, sizeCheckLabelForStep("landolt")).label).toBe("6/3");
    expect(sizeValues(-1, 3000).label).toBe("6/5");
    expect(() => sizeValues(-2, 3000)).toThrow();
  });

  it("Show bars picks the crowded fit, through the same mapping as the C test (L4)", () => {
    expect(landoltTestFormat("isolated")).toBe("single");
    expect(landoltTestFormat("crowded")).toBe("landolt-crowded");
  });
});

describe("landoltDrawnRows", () => {
  it("asks for height = mm x CSS px per mm x pixel ratio, and a fifth of it for every other row", () => {
    const rows = landoltDrawnRows({
      letterHeightMm: 10,
      cssPxPerMm: 4,
      devicePixelRatio: 1.5,
      c: C,
      bars: null,
    });
    expect(rows.map((row) => row.term)).toEqual([
      "C height (partly filled pixels counted)",
      "Ring width, left side",
      "Ring width, top",
      "Gap",
    ]);
    expect(rows.map((row) => row.askedDevicePx)).toEqual([60, 12, 12, 12]);
    expect(rows.map((row) => row.drawnDevicePx)).toEqual([15.2, 3.1, 2.9, 3.05]);
  });

  it("adds the two bar rows only when bars are measured", () => {
    const rows = landoltDrawnRows({
      letterHeightMm: 10,
      cssPxPerMm: 4,
      devicePixelRatio: 1.5,
      c: C,
      bars: { barTopThicknessDevicePx: 2.5, cToBarGapDevicePx: null },
    });
    expect(rows.slice(4)).toEqual([
      { term: "Bar thickness, top bar", askedDevicePx: 12, drawnDevicePx: 2.5 },
      { term: "Gap from C to top bar", askedDevicePx: 12, drawnDevicePx: null },
    ]);
  });

  it("Drawn does not change when the requested size changes", () => {
    const drawnAt = (letterHeightMm: number) =>
      landoltDrawnRows({ letterHeightMm, cssPxPerMm: 4, devicePixelRatio: 1.5, c: C, bars: null }).map(
        (row) => row.drawnDevicePx,
      );
    expect(drawnAt(1)).toEqual(drawnAt(50));
  });
});

describe("value text", () => {
  it("writes device px with mm after it", () => {
    expect(devicePxMmText(11.42, 3.5, 2)).toBe("11.42 px (1.63 mm)");
  });

  it("writes drawn minus asked in px and percent with one decimal", () => {
    expect(differenceText(11.73, 11.42)).toBe("+0.31 px (+2.7%)");
    expect(differenceText(11.11, 11.42)).toBe("-0.31 px (-2.7%)");
    expect(differenceText(11.42, 11.42)).toBe("+0.00 px (+0.0%)");
  });

  it("fills the lines under the table word for word", () => {
    expect(partialEdgeLine(6)).toBe(
      "Partly filled edge pixels: 6. Edge pixels that are only partly filled are counted by how full they are.",
    );
    expect(farEdgeLine(0.875)).toBe("The far edge of the C falls 0.88 of the way into a pixel.");
    expect(backingScaleLine(1.01)).toBe("Canvas pixels per screen pixel: 1.010.");
    expect(gridOffsetLine(0.63, 0.5)).toBe(
      "Canvas offset from the pixel grid, at the current scroll position: 0.63, 0.50 px.",
    );
  });
});

describe("magnifiedPixelSize", () => {
  it("is floor(320 / side), at least 1", () => {
    expect(magnifiedPixelSize(15)).toBe(21);
    expect(magnifiedPixelSize(160)).toBe(2);
    expect(magnifiedPixelSize(161)).toBe(1);
    expect(magnifiedPixelSize(900)).toBe(1);
  });
});

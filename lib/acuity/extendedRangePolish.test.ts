/**
 * Polish build for the extended range and crowding: the pure pieces behind
 * each size page and wording change. Item codes are the review's.
 */
import { describe, expect, it } from "vitest";
import { msgScreenCannotShow } from "./distanceSetup";
import { landoltLabelForStep } from "./landoltLabel";
import { msgCScreenCannotShow } from "./landoltWording";
import { logMarToSnellenLabel } from "./logmar";
import { computeTestLevels } from "./testLevels";
import { C_FINEST_STEP_INDEX } from "./landoltStaircase";
import { landoltTestFormat } from "./landoltRun";
import {
  DIFFERENCE_NO_READING,
  DRAWN_NO_INK,
  DRAWN_SECTION_HEADING,
  LANDOLT_DRAWN_TERMS,
  MAGNIFIED_ACTUAL_SIZE_CAPTION,
  MAGNIFIED_CAPTION,
  SCREEN_RESOLUTION_NOTE,
  barsSwitchNotice,
  differenceCellText,
  drawnCellText,
  keepRectIfUnchanged,
  landoltMeasuredCopyLines,
  landoltPixelLines,
  landoltReservedTargetCssPx,
  magnifiedCanvasSideDevicePx,
  magnifiedCaption,
  showsScreenResolutionNote,
  sizeCheckCopyText,
  sizeValues,
  withLandoltMeasured,
  type DrawnRow,
} from "./sizeCheck";

describe("B1: the magnified canvas keeps a 2-square margin on every side", () => {
  it("side 10, outline 10.4, N 32 gives (11 + 4) x 32 = 480", () => {
    expect(
      magnifiedCanvasSideDevicePx({
        sideDevicePx: 10,
        outlineOriginDevicePx: 0,
        outlineSideDevicePx: 10.4,
        squareDevicePx: 32,
      }),
    ).toBe(480);
  });

  it("uses the drawn side when the outline falls inside it", () => {
    expect(
      magnifiedCanvasSideDevicePx({
        sideDevicePx: 19,
        outlineOriginDevicePx: 4.16,
        outlineSideDevicePx: 10.4,
        squareDevicePx: 16,
      }),
    ).toBe((19 + 4) * 16);
  });

  it("counts the outline's origin: a crowded outline that reaches past the pixels", () => {
    expect(
      magnifiedCanvasSideDevicePx({
        sideDevicePx: 14,
        outlineOriginDevicePx: 4.2,
        outlineSideDevicePx: 10.5,
        squareDevicePx: 10,
      }),
    ).toBe((15 + 4) * 10);
  });
});

describe("B2: the fine end greyed by the screen's pixels says so", () => {
  it("shows the note only for the C when the screen's pixels limit the fine end", () => {
    expect(showsScreenResolutionNote("landolt", "screen-resolution")).toBe(true);
    expect(showsScreenResolutionNote("landolt", "viewport-size")).toBe(false);
    expect(showsScreenResolutionNote("landolt", "requested-bound")).toBe(false);
    expect(showsScreenResolutionNote("landolt", null)).toBe(false);
    expect(showsScreenResolutionNote("H", "screen-resolution")).toBe(false);
    expect(showsScreenResolutionNote("Z", "screen-resolution")).toBe(false);
  });

  it("has the agreed wording", () => {
    expect(SCREEN_RESOLUTION_NOTE).toBe(
      "The smallest sizes are greyed out because this screen’s pixels are too large to draw them sharply. A bigger window won’t help. A screen with finer pixels, or a longer test distance, will.",
    );
  });

  it("a coarse screen at 2 m reports screen-resolution for the C, so the note shows", () => {
    const levels = computeTestLevels({
      distanceMm: 2000,
      pixelPitchMm: 0.3,
      cssPxPerMm: 1 / 0.3,
      viewportWidthCssPx: 2560,
      viewportHeightCssPx: 1440,
      format: landoltTestFormat("isolated"),
      finestStepIndex: C_FINEST_STEP_INDEX,
    });
    expect(levels.finestLimitedBy).toBe("screen-resolution");
    expect(showsScreenResolutionNote("landolt", levels.finestLimitedBy)).toBe(true);
  });
});

describe("B3: a crowded C that cannot fit names the smaller option", () => {
  it("isolated: today's message, unchanged", () => {
    expect(msgCScreenCannotShow(3000, "isolated")).toBe(msgScreenCannotShow(3000));
    expect(msgCScreenCannotShow(2000, "isolated")).toBe(msgScreenCannotShow(2000));
  });

  it("crowded: today's message, then the isolated C", () => {
    expect(msgCScreenCannotShow(3000, "crowded")).toBe(
      `${msgScreenCannotShow(3000)} Or choose Isolated C, which needs less room.`,
    );
    expect(msgCScreenCannotShow(2000, "crowded")).toBe(
      `${msgScreenCannotShow(2000)} Or choose Isolated C, which needs less room.`,
    );
  });
});

describe("U2: turning the bars on says when it moved the size", () => {
  const label = landoltLabelForStep;

  it("names the asked and shown sizes", () => {
    expect(
      barsSwitchNotice({ askedStepIndex: 10, shownStepIndex: 9, showBars: true, labelForStep: label }),
    ).toBe("6/60 doesn’t fit with bars, so 6/48 is shown.");
  });

  it("says nothing when the size did not move, when the bars went off, or when nothing fits", () => {
    expect(barsSwitchNotice({ askedStepIndex: 5, shownStepIndex: 5, showBars: true, labelForStep: label })).toBeNull();
    expect(barsSwitchNotice({ askedStepIndex: 10, shownStepIndex: 9, showBars: false, labelForStep: label })).toBeNull();
    expect(barsSwitchNotice({ askedStepIndex: 10, shownStepIndex: null, showBars: true, labelForStep: label })).toBeNull();
    expect(barsSwitchNotice({ askedStepIndex: null, shownStepIndex: 9, showBars: true, labelForStep: label })).toBeNull();
  });
});

describe("U3: the drawing area keeps one height with bars on or off", () => {
  it("is the larger of the largest C alone and the largest crowded target", () => {
    expect(
      landoltReservedTargetCssPx({ largestIsolatedLetterCssPx: 200, largestCrowdedLetterCssPx: 100 }),
    ).toBe(200);
    expect(
      landoltReservedTargetCssPx({ largestIsolatedLetterCssPx: 200, largestCrowdedLetterCssPx: 150 }),
    ).toBe(150 * (9 / 5));
  });

  it("covers a window where only the C alone fits, or nothing fits", () => {
    expect(
      landoltReservedTargetCssPx({ largestIsolatedLetterCssPx: 40, largestCrowdedLetterCssPx: null }),
    ).toBe(40);
    expect(
      landoltReservedTargetCssPx({ largestIsolatedLetterCssPx: null, largestCrowdedLetterCssPx: null }),
    ).toBe(0);
  });
});

describe("U4: an unmoved canvas does not replace the stored position", () => {
  const previous = { key: "a", leftCssPx: 10.5, topCssPx: 200 };

  it("keeps the same object when left and top are unchanged", () => {
    expect(keepRectIfUnchanged(previous, { key: "a", leftCssPx: 10.5, topCssPx: 200 })).toBe(previous);
  });

  it("takes the new position when it moved, or for another drawing", () => {
    const moved = { key: "a", leftCssPx: 10.5, topCssPx: 180 };
    expect(keepRectIfUnchanged(previous, moved)).toBe(moved);
    const other = { key: "b", leftCssPx: 10.5, topCssPx: 200 };
    expect(keepRectIfUnchanged(previous, other)).toBe(other);
    expect(keepRectIfUnchanged(null, moved)).toBe(moved);
  });
});

describe("U5: an unmagnified view is captioned as actual size", () => {
  it("N of 1 says actual size; anything larger keeps the square caption", () => {
    expect(magnifiedCaption(1)).toBe("Shown at actual size. Red marks the size asked for.");
    expect(MAGNIFIED_ACTUAL_SIZE_CAPTION).toBe(magnifiedCaption(1));
    expect(magnifiedCaption(2)).toBe(MAGNIFIED_CAPTION);
    expect(magnifiedCaption(32)).toBe("Each square is one screen pixel. Red marks the size asked for.");
  });
});

const ROWS: DrawnRow[] = [
  { term: LANDOLT_DRAWN_TERMS[0], askedDevicePx: 60, drawnDevicePx: 59.5 },
  { term: LANDOLT_DRAWN_TERMS[3], askedDevicePx: 12, drawnDevicePx: null },
];

describe("U9: a line with no ink says so", () => {
  it("Drawn: no ink on this line; Difference: no reading", () => {
    expect(drawnCellText(ROWS[1]!, 4, 1.5)).toBe("No ink on this line");
    expect(differenceCellText(ROWS[1]!)).toBe("No reading");
    expect(DRAWN_NO_INK).toBe("No ink on this line");
    expect(DIFFERENCE_NO_READING).toBe("No reading");
  });

  it("a measured line keeps its value and difference", () => {
    expect(drawnCellText(ROWS[0]!, 4, 1.5)).toBe("59.50 px (9.92 mm)");
    expect(differenceCellText(ROWS[0]!)).toBe("-0.50 px (-0.8%)");
  });
});

describe("L2: the measured section is named apart from the bounding-box row", () => {
  it("heading and height row", () => {
    expect(DRAWN_SECTION_HEADING).toBe("Measured from the screen pixels");
    expect(LANDOLT_DRAWN_TERMS[0]).toBe("C height (partly filled pixels counted)");
  });
});

describe("U8: the C copy text carries the measured section", () => {
  const PIXEL_LINES = landoltPixelLines(
    { heightDevicePx: 59.5, ringLeftDevicePx: 12, ringTopDevicePx: 12, gapDevicePx: null, partialEdgePixels: 3 },
    { farEdgeFraction: 0.5, backingScale: 1.004, gridOffsetXDevicePx: 0.25, gridOffsetYDevicePx: 0 },
  );
  const MEASURED = landoltMeasuredCopyLines({ rows: ROWS, pixelLines: PIXEL_LINES, cssPxPerMm: 4, devicePixelRatio: 1.5 });

  it("lists the rows and the four pixel lines in the on-screen wording", () => {
    expect(MEASURED).toEqual([
      "Measured from the screen pixels",
      "C height (partly filled pixels counted): Asked for 60.00 px (10.00 mm); Drawn 59.50 px (9.92 mm); Difference -0.50 px (-0.8%)",
      "Gap: Asked for 12.00 px (2.00 mm); Drawn No ink on this line; Difference No reading",
      "Partly filled edge pixels: 3. Edge pixels that are only partly filled are counted by how full they are.",
      "The far edge of the C falls 0.50 of the way into a pixel.",
      "Canvas pixels per screen pixel: 1.004.",
      "Canvas offset from the pixel grid, at the current scroll position: 0.25, 0.00 px.",
    ]);
  });

  const INPUT = {
    distanceMm: 3000 as const,
    drawnDevicePx: 273,
    cssPxPerMm: 4,
    devicePixelRatio: 1.5,
    dateIso: "2026-12-13",
    userAgent: "Test",
  };

  it("appends after the C copy text once measured", () => {
    const base = sizeCheckCopyText({ ...INPUT, values: sizeValues(5, 3000), letter: "landolt" });
    expect(withLandoltMeasured(base, "landolt", MEASURED)).toBe(`${base}\n${MEASURED.join("\n")}`);
    expect(withLandoltMeasured(base, "landolt", null)).toBe(base);
  });

  it("leaves the letter copy text byte for byte as it is", () => {
    for (const letter of ["H", "Z"] as const) {
      const base = sizeCheckCopyText({ ...INPUT, values: sizeValues(5, 3000), letter });
      expect(withLandoltMeasured(base, letter, MEASURED)).toBe(base);
    }
  });
});

describe("L4: the C labels agree with the shared Snellen table over the whole C range", () => {
  it.each(Array.from({ length: 14 }, (_, offset) => offset - 3))("step %i", (step) => {
    expect(landoltLabelForStep(step)).toBe(logMarToSnellenLabel(step / 10));
  });
});

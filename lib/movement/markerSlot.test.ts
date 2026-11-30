import { describe, expect, it } from "vitest";
import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import { mmToCssPx } from "@/lib/calibration";
import { letterLayout, markerSlot } from "./markerSlot";

/** 1280 x 585 CSS window, 4.176 CSS px per mm, DPR 1.5. */
const WINDOW = { viewportWidthCssPx: 1280, viewportHeightCssPx: 585, cssPxPerMm: 4.176, devicePixelRatio: 1.5 };

function letterCssPx(stepIndex: number, distanceMm: number): number {
  return mmToCssPx(letterHeightMmForLogMar(stepIndex / 10, distanceMm), WINDOW.cssPxPerMm);
}

describe("marker slot", () => {
  it("100 mm asked: cell 78 device px, side 624 device px = 416 CSS px = 99.6 mm", () => {
    const slot = markerSlot(WINDOW);
    // 100 x 4.176 x 1.5 = 626.4 device px; / 8 = 78.3, rounded to 78.
    expect(slot.cellDevicePx).toBe(78);
    expect(slot.sideDevicePx).toBe(624);
    expect(slot.sideCssPx).toBe(416);
    expect(slot.drawnSideMm).toBeCloseTo(99.617, 3);
    expect(slot.quietZoneDevicePx).toBe(78);
  });

  it("sits one quiet-zone cell plus 24 CSS px in from the right edge, vertically centred, on whole device pixels", () => {
    const slot = markerSlot(WINDOW);
    // Right gap = 78 + 36 = 114 device px = 52 + 24 = 76 CSS px.
    expect(slot.rightGapDevicePx).toBe(114);
    // 1920 - 114 - 624 = 1182 device px = 788 CSS px; (877 - 624) / 2 = 126.5, rounded to 127.
    expect(slot.leftDevicePx).toBe(1182);
    expect(slot.leftCssPx).toBe(788);
    expect(slot.topDevicePx).toBe(127);
    expect(slot.leftCssPx + slot.sideCssPx + 76).toBe(1280);
    // Content area = 1280 - (416 + 76 + 24).
    expect(slot.contentWidthCssPx).toBe(764);
  });

  it("the whole quiet zone is inside the window, with 24 CSS px of page beyond it", () => {
    const slot = markerSlot(WINDOW);
    const windowWidthDevicePx = 1280 * 1.5;
    const windowHeightDevicePx = Math.floor(585 * 1.5);
    const quietRightDevicePx = slot.leftDevicePx + slot.sideDevicePx + slot.quietZoneDevicePx;
    // 1182 + 624 + 78 = 1884 device px; 1920 - 1884 = 36 device px = 24 CSS px of page.
    expect(quietRightDevicePx).toBe(1884);
    expect(windowWidthDevicePx - quietRightDevicePx).toBe(36);
    // Top and bottom: 127 - 78 = 49 >= 0; 127 + 624 + 78 = 829 <= 877.
    expect(slot.topDevicePx - slot.quietZoneDevicePx).toBe(49);
    expect(slot.topDevicePx + slot.sideDevicePx + slot.quietZoneDevicePx).toBe(829);
    expect(829).toBeLessThanOrEqual(windowHeightDevicePx);
  });

  it("the drawn side does not depend on where the marker sits", () => {
    const narrow = markerSlot({ ...WINDOW, viewportWidthCssPx: 1000 });
    const wide = markerSlot(WINDOW);
    expect(narrow.drawnSideMm).toBe(wide.drawnSideMm);
    expect(narrow.sideDevicePx).toBe(624);
    expect(narrow.leftDevicePx).toBe(wide.leftDevicePx - 420);
  });
});

describe("letter beside the marker or between letters", () => {
  const slot = markerSlot(WINDOW);

  it("3 m: 6/12 to 6/38 side by side, 6/48 and 6/60 between letters", () => {
    // 5L + 48 <= 764: 6/38 L = 27.530 mm = 114.97 CSS px, 622.8 fits; 6/48 L = 34.659 mm = 144.74 CSS px, 771.7 does not.
    const layouts = [3, 4, 5, 6, 7, 8, 9, 10].map((stepIndex) =>
      letterLayout({ slot, viewportHeightCssPx: 585, letterHeightCssPx: letterCssPx(stepIndex, 3000) }),
    );
    expect(layouts).toEqual([
      "side-by-side",
      "side-by-side",
      "side-by-side",
      "side-by-side",
      "side-by-side",
      "side-by-side",
      "between-letters",
      "between-letters",
    ]);
  });

  it("3 m, 6/60: between letters", () => {
    // L = 43.634 mm = 182.21 CSS px; 5L + 48 = 959.1 > 764.
    expect(letterLayout({ slot, viewportHeightCssPx: 585, letterHeightCssPx: letterCssPx(10, 3000) })).toBe(
      "between-letters",
    );
  });

  it("2 m, 6/60: side by side", () => {
    // L = 29.089 mm = 121.48 CSS px; 5L + 48 = 655.4 <= 764.
    expect(letterLayout({ slot, viewportHeightCssPx: 585, letterHeightCssPx: letterCssPx(10, 2000) })).toBe(
      "side-by-side",
    );
  });

  it("a window too short for the marker plus 48 px is between letters", () => {
    expect(letterLayout({ slot, viewportHeightCssPx: 463, letterHeightCssPx: 20 })).toBe("between-letters");
    expect(letterLayout({ slot, viewportHeightCssPx: 464, letterHeightCssPx: 20 })).toBe("side-by-side");
  });
});

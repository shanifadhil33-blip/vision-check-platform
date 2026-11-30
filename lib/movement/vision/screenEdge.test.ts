import { describe, expect, it } from "vitest";
import { quadCentre } from "./geometry";
import { createMarkerDetector, MARKER_CELLS_ACROSS, MOVEMENT_MARKER_ID } from "./markers";
import { singleMarkerSizeCameraPx } from "./markerSize";
import { refineQuad } from "./refine";
import { greyToRgba, markerRects, renderGrey } from "./synthetic";

/**
 * The main screen keeps the marker's whole one-cell white quiet zone inside
 * the window, then 24 CSS px of page before the window edge (markerSlot.ts).
 * The page can be dark, so the worst case is exactly one cell of white on the
 * right and dark beyond it: page, then screen bezel. Marker 0 at 3 m is about
 * 11.4 camera px per cell.
 */
describe("marker beside a dark page and bezel, its one-cell quiet zone white", () => {
  it("is found and refined to within 0.1 px of its true side", () => {
    const cellCameraPx = 11.4;
    const leftCameraPx = 40.3;
    const topCameraPx = 30.6;
    const sideCameraPx = cellCameraPx * MARKER_CELLS_ACROSS;
    const rects = markerRects(MOVEMENT_MARKER_ID, leftCameraPx, topCameraPx, cellCameraPx);
    const bezelLeftCameraPx = leftCameraPx + sideCameraPx + cellCameraPx;
    const widthCameraPx = 160;
    const heightCameraPx = 160;
    const image = renderGrey({
      widthCameraPx,
      heightCameraPx,
      blackRects: [
        ...rects.blackRects,
        { leftCameraPx: bezelLeftCameraPx, topCameraPx: 0, rightCameraPx: widthCameraPx, bottomCameraPx: heightCameraPx },
      ],
      whiteRects: rects.whiteRects,
      noiseSigmaGrey: 2,
      seed: 11,
    });
    const found = createMarkerDetector()
      .detect(greyToRgba(image), widthCameraPx, heightCameraPx, {
        scaleX: 1,
        scaleY: 1,
        originXCameraPx: 0,
        originYCameraPx: 0,
      })
      .find((marker) => marker.markerId === MOVEMENT_MARKER_ID);
    expect(found).toBeDefined();
    const refined = refineQuad(image, found!.rawCorners, { cellsAcross: MARKER_CELLS_ACROSS });
    expect(refined).not.toBeNull();
    expect(Math.abs(singleMarkerSizeCameraPx(refined!.corners)! - sideCameraPx)).toBeLessThan(0.1);
    const centre = quadCentre(refined!.corners)!;
    expect(Math.abs(centre.xCameraPx - (leftCameraPx + sideCameraPx / 2))).toBeLessThan(0.1);
  });
});

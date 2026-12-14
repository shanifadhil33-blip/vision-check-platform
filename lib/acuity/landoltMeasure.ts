/**
 * Measures a drawn Landolt C, and its bars, from the pixels a canvas drew.
 * Pure numbers in, numbers out (AGENTS.md rule 1).
 *
 * Input is one alpha value per pixel (0..255), row by row, read back from a
 * canvas that was cleared to transparent before the ink went on. Coverage of
 * a pixel is a = alpha / 255. Every length below is in device pixels and is
 * read off the alpha values; the layout passed in only says which row or
 * column to read.
 */

const ALPHA_FULL = 255;

/** One run of ink along a row or column, with sub-pixel edges. */
export type InkRun = {
  /** Index of the first inked pixel plus the uncovered part of that pixel. */
  startEdgeDevicePx: number;
  /** Index of the last inked pixel plus the covered part of that pixel. */
  endEdgeDevicePx: number;
  /** Sum of coverage over the run. */
  widthDevicePx: number;
  firstIndex: number;
  lastIndex: number;
  firstPartial: boolean;
  lastPartial: boolean;
  /** Partly filled pixels (0 < a < 1) at the two ends; a one-pixel run counts once. */
  partialEndPixels: number;
};

function isPartialAlpha(alpha: number): boolean {
  return alpha > 0 && alpha < ALPHA_FULL;
}

/**
 * Every ink run along one row or column of alpha values (0..255). A run is
 * consecutive pixels with coverage above 0.
 */
export function edgesAlong(profileAlpha: ArrayLike<number>): InkRun[] {
  const runs: InkRun[] = [];
  const alphaAt = (at: number): number => profileAlpha[at] ?? 0;
  let index = 0;
  while (index < profileAlpha.length) {
    if (alphaAt(index) <= 0) {
      index += 1;
      continue;
    }
    const firstIndex = index;
    let widthDevicePx = 0;
    while (index < profileAlpha.length && alphaAt(index) > 0) {
      widthDevicePx += alphaAt(index) / ALPHA_FULL;
      index += 1;
    }
    const lastIndex = index - 1;
    const firstAlpha = alphaAt(firstIndex);
    const lastAlpha = alphaAt(lastIndex);
    const firstPartial = isPartialAlpha(firstAlpha);
    const lastPartial = isPartialAlpha(lastAlpha);
    const partialEndPixels =
      firstIndex === lastIndex
        ? firstPartial
          ? 1
          : 0
        : (firstPartial ? 1 : 0) + (lastPartial ? 1 : 0);
    runs.push({
      startEdgeDevicePx: firstIndex + (1 - firstAlpha / ALPHA_FULL),
      endEdgeDevicePx: lastIndex + lastAlpha / ALPHA_FULL,
      widthDevicePx,
      firstIndex,
      lastIndex,
      firstPartial,
      lastPartial,
      partialEndPixels,
    });
  }
  return runs;
}

/** Index of the pixel whose centre is nearest the position, kept inside 0..count-1. */
export function pixelIndexNearest(positionDevicePx: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.round(positionDevicePx - 0.5)));
}

function columnAlpha(alpha: ArrayLike<number>, widthDevicePx: number, heightDevicePx: number, x: number): number[] {
  const column: number[] = [];
  for (let y = 0; y < heightDevicePx; y += 1) {
    column.push(alpha[y * widthDevicePx + x] ?? 0);
  }
  return column;
}

function rowAlpha(alpha: ArrayLike<number>, widthDevicePx: number, y: number): number[] {
  return Array.from({ length: widthDevicePx }, (_, x) => alpha[y * widthDevicePx + x] ?? 0);
}

function assertImage(alpha: ArrayLike<number>, widthDevicePx: number, heightDevicePx: number): void {
  if (!Number.isInteger(widthDevicePx) || !Number.isInteger(heightDevicePx) || widthDevicePx < 1 || heightDevicePx < 1) {
    throw new RangeError("width and height must be whole numbers of at least 1");
  }
  if (alpha.length !== widthDevicePx * heightDevicePx) {
    throw new RangeError("alpha must hold one value per pixel");
  }
}

/** Where the C was drawn, in device px: gap right, centre and outer diameter. */
export type LandoltCLayout = {
  centreXDevicePx: number;
  centreYDevicePx: number;
  outerDiameterDevicePx: number;
};

/** Null where the line holds no ink to measure. */
export type LandoltCMeasurement = {
  heightDevicePx: number | null;
  ringLeftDevicePx: number | null;
  ringTopDevicePx: number | null;
  gapDevicePx: number | null;
  partialEdgePixels: number;
};

/**
 * Measures a gap-right C from its alpha values.
 * - heightDevicePx: column nearest the centre, last run's end edge minus first run's start edge.
 * - ringLeftDevicePx: row nearest the centre, width of the first run.
 * - ringTopDevicePx: column nearest the centre, width of the first run.
 * - gapDevicePx: column nearest centre + 2D/5, from the end edge of the run above
 *   the centre to the start edge of the run below it; 0 when ink crosses the centre.
 * - partialEdgePixels: distinct partly filled pixels among the end pixels
 *   these four values are read from.
 */
export function measureLandoltC(
  alpha: ArrayLike<number>,
  widthDevicePx: number,
  heightDevicePx: number,
  layout: LandoltCLayout,
): LandoltCMeasurement {
  assertImage(alpha, widthDevicePx, heightDevicePx);
  const centreColumn = pixelIndexNearest(layout.centreXDevicePx, widthDevicePx);
  const centreRow = pixelIndexNearest(layout.centreYDevicePx, heightDevicePx);
  const gapColumn = pixelIndexNearest(
    layout.centreXDevicePx + (2 * layout.outerDiameterDevicePx) / 5,
    widthDevicePx,
  );

  const partial = new Set<number>();
  const addFirst = (run: InkRun, toPixel: (index: number) => number): void => {
    if (run.firstPartial) partial.add(toPixel(run.firstIndex));
  };
  const addLast = (run: InkRun, toPixel: (index: number) => number): void => {
    if (run.lastPartial) partial.add(toPixel(run.lastIndex));
  };
  const inColumn = (x: number) => (y: number) => y * widthDevicePx + x;
  const inRow = (y: number) => (x: number) => y * widthDevicePx + x;

  const centreRuns = edgesAlong(columnAlpha(alpha, widthDevicePx, heightDevicePx, centreColumn));
  let measuredHeightDevicePx: number | null = null;
  let ringTopDevicePx: number | null = null;
  const first = centreRuns[0];
  const last = centreRuns.at(-1);
  if (first !== undefined && last !== undefined) {
    measuredHeightDevicePx = last.endEdgeDevicePx - first.startEdgeDevicePx;
    ringTopDevicePx = first.widthDevicePx;
    addFirst(first, inColumn(centreColumn));
    addLast(first, inColumn(centreColumn));
    addLast(last, inColumn(centreColumn));
  }

  const rowRuns = edgesAlong(rowAlpha(alpha, widthDevicePx, centreRow));
  let ringLeftDevicePx: number | null = null;
  const leftRun = rowRuns[0];
  if (leftRun !== undefined) {
    ringLeftDevicePx = leftRun.widthDevicePx;
    addFirst(leftRun, inRow(centreRow));
    addLast(leftRun, inRow(centreRow));
  }

  const gapRuns = edgesAlong(columnAlpha(alpha, widthDevicePx, heightDevicePx, gapColumn));
  const centreY = layout.centreYDevicePx;
  let gapDevicePx: number | null = null;
  const crossing = gapRuns.find((run) => run.startEdgeDevicePx < centreY && run.endEdgeDevicePx > centreY);
  if (crossing !== undefined) {
    gapDevicePx = 0;
  } else {
    const above = gapRuns.filter((run) => run.endEdgeDevicePx <= centreY).at(-1);
    const below = gapRuns.find((run) => run.startEdgeDevicePx >= centreY);
    if (above !== undefined && below !== undefined) {
      gapDevicePx = below.startEdgeDevicePx - above.endEdgeDevicePx;
      addLast(above, inColumn(gapColumn));
      addFirst(below, inColumn(gapColumn));
    }
  }

  return {
    heightDevicePx: measuredHeightDevicePx,
    ringLeftDevicePx,
    ringTopDevicePx,
    gapDevicePx,
    partialEdgePixels: partial.size,
  };
}

export type LandoltBarsMeasurement = {
  barTopThicknessDevicePx: number | null;
  cToBarGapDevicePx: number | null;
};

/**
 * Measures the top bar of a crowded C on the column nearest the centre:
 * the first run is the bar, the second is the top of the C.
 */
export function measureLandoltBars(
  alpha: ArrayLike<number>,
  widthDevicePx: number,
  heightDevicePx: number,
  layout: Pick<LandoltCLayout, "centreXDevicePx">,
): LandoltBarsMeasurement {
  assertImage(alpha, widthDevicePx, heightDevicePx);
  const column = pixelIndexNearest(layout.centreXDevicePx, widthDevicePx);
  const runs = edgesAlong(columnAlpha(alpha, widthDevicePx, heightDevicePx, column));
  const bar = runs[0];
  const cTop = runs[1];
  return {
    barTopThicknessDevicePx: bar === undefined ? null : bar.widthDevicePx,
    cToBarGapDevicePx: bar === undefined || cTop === undefined ? null : cTop.startEdgeDevicePx - bar.endEdgeDevicePx,
  };
}

export type PixelAlignment = {
  /**
   * How far the C's own far edge reaches into its pixel: the fractional part of
   * (cOffsetCssPx + letterHeightCssPx) x dpr. With bars this is the C, not the outer bar.
   */
  farEdgeFraction: number;
  /** Backing store side over requested side in device px, to 3 decimals. */
  backingScale: number;
  /** Fractional part of the canvas's left and top in device px, to 2 decimals. */
  gridOffsetXDevicePx: number;
  gridOffsetYDevicePx: number;
};

function fractionalPart(value: number): number {
  return value - Math.floor(value);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * requestedSideCssPx is the whole target (the C, or the C inside its bars) and
 * sets the backing scale. letterHeightCssPx and cOffsetCssPx place the C itself
 * inside it (offset 0 without bars, 2/5 of the C with bars) for the far edge.
 */
export function pixelAlignment(input: {
  requestedSideCssPx: number;
  letterHeightCssPx: number;
  cOffsetCssPx: number;
  devicePixelRatio: number;
  backingSideDevicePx: number;
  leftCssPx: number;
  topCssPx: number;
}): PixelAlignment {
  const requestedSideDevicePx = input.requestedSideCssPx * input.devicePixelRatio;
  const cFarEdgeDevicePx = (input.cOffsetCssPx + input.letterHeightCssPx) * input.devicePixelRatio;
  return {
    farEdgeFraction: fractionalPart(cFarEdgeDevicePx),
    backingScale: roundTo(input.backingSideDevicePx / requestedSideDevicePx, 3),
    gridOffsetXDevicePx: roundTo(fractionalPart(input.leftCssPx * input.devicePixelRatio), 2),
    gridOffsetYDevicePx: roundTo(fractionalPart(input.topCssPx * input.devicePixelRatio), 2),
  };
}

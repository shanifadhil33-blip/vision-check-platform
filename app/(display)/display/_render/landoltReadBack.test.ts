import { describe, expect, it } from "vitest";
import { alphaChannelOf, drawLandoltTarget, type LandoltDrawContext } from "./landoltFill";

/**
 * A context that counts fillRect and getImageData calls. getImageData returns
 * RGBA whose alpha is the number of fillRect calls so far, so a read before
 * and after the bars differ.
 */
function countingContext(sideDevicePx: number) {
  const events: string[] = [];
  let fillRects = 0;
  const noop = () => undefined;
  const ctx: LandoltDrawContext = {
    fillStyle: "#000000",
    globalCompositeOperation: "source-over",
    setTransform: noop,
    translate: noop,
    scale: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    rect: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    closePath: noop,
    fill: noop,
    clearRect: noop,
    fillRect: () => {
      fillRects += 1;
      events.push("fillRect");
    },
    getImageData: () => {
      events.push("getImageData");
      const data = new Uint8ClampedArray(sideDevicePx * sideDevicePx * 4);
      for (let index = 3; index < data.length; index += 4) data[index] = fillRects;
      return { data };
    },
  };
  return { ctx, events };
}

const INPUT = { direction: "right", dpr: 1, letterHeightCssPx: 50, sideDevicePx: 4 } as const;

describe("drawLandoltTarget read-back", () => {
  it("without onReadBack reads the pixels once, as after Build 2 (crowded and alone)", () => {
    for (const crowded of [false, true]) {
      const { ctx, events } = countingContext(4);
      drawLandoltTarget(ctx, { ...INPUT, crowded });
      expect(events.filter((event) => event === "getImageData")).toHaveLength(1);
      expect(events.indexOf("getImageData")).toBe(0);
    }
  });

  it("crowded: stage c is read before the first bar, stage target after the bars and before the white fill", () => {
    const { ctx, events } = countingContext(4);
    const stages: { stage: string; firstAlpha: number | undefined; length: number }[] = [];
    drawLandoltTarget(ctx, {
      ...INPUT,
      crowded: true,
      onReadBack: (stage, alpha, widthDevicePx, heightDevicePx) => {
        stages.push({ stage, firstAlpha: alpha[0], length: alpha.length });
        expect([widthDevicePx, heightDevicePx]).toEqual([4, 4]);
      },
    });
    // 4 bars, then the white fill.
    expect(stages).toEqual([
      { stage: "c", firstAlpha: 0, length: 16 },
      { stage: "target", firstAlpha: 4, length: 16 },
    ]);
    expect(events).toEqual([
      "getImageData",
      "fillRect",
      "fillRect",
      "fillRect",
      "fillRect",
      "getImageData",
      "fillRect",
    ]);
  });

  it("alone: stage target gets the same pixels as stage c, as a separate copy", () => {
    const { ctx, events } = countingContext(4);
    const arrays: Uint8ClampedArray[] = [];
    drawLandoltTarget(ctx, {
      ...INPUT,
      crowded: false,
      onReadBack: (_stage, alpha) => {
        arrays.push(alpha);
      },
    });
    expect(arrays).toHaveLength(2);
    expect(Array.from(arrays[1] ?? [])).toEqual(Array.from(arrays[0] ?? []));
    expect(arrays[1]).not.toBe(arrays[0]);
    expect(events.filter((event) => event === "getImageData")).toHaveLength(1);
  });
});

describe("alphaChannelOf", () => {
  it("copies the fourth byte of each pixel", () => {
    const rgba = new Uint8ClampedArray([1, 2, 3, 40, 5, 6, 7, 80]);
    expect(Array.from(alphaChannelOf(rgba, 2))).toEqual([40, 80]);
  });
});

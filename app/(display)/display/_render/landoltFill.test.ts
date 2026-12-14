import { describe, expect, it } from "vitest";
import { LANDOLT_CROWDED_SIZE_MULTIPLE } from "@/lib/acuity/landoltShape";
import {
  drawLandoltTarget,
  landoltCanvasSideDevicePx,
  landoltCOffsetCssPx,
  landoltTargetSideCssPx,
  type LandoltDrawContext,
} from "./landoltFill";

type Call = { name: string; args: unknown[]; fillStyle: unknown; composite: unknown; transform: number[] };

/** Records every call with the fill style, composite mode and transform in force at the time. */
function recorder(sideDevicePx: number): { ctx: LandoltDrawContext; calls: Call[] } {
  const calls: Call[] = [];
  let transform = [1, 0, 0, 1, 0, 0];
  const state = {
    fillStyle: "#123456" as LandoltDrawContext["fillStyle"],
    globalCompositeOperation: "source-over" as GlobalCompositeOperation,
  };
  const log = (name: string, args: unknown[]) =>
    calls.push({ name, args, fillStyle: state.fillStyle, composite: state.globalCompositeOperation, transform });
  const ctx = {
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value) {
      state.fillStyle = value;
    },
    get globalCompositeOperation() {
      return state.globalCompositeOperation;
    },
    set globalCompositeOperation(value) {
      state.globalCompositeOperation = value;
    },
    setTransform: (...args: number[]) => {
      transform = args;
      log("setTransform", args);
    },
    translate: (...args: number[]) => log("translate", args),
    scale: (...args: number[]) => log("scale", args),
    save: () => log("save", []),
    restore: () => log("restore", []),
    beginPath: () => log("beginPath", []),
    rect: (...args: number[]) => log("rect", args),
    clip: () => log("clip", []),
    moveTo: (...args: number[]) => log("moveTo", args),
    lineTo: (...args: number[]) => log("lineTo", args),
    arc: (...args: unknown[]) => log("arc", args),
    closePath: () => log("closePath", []),
    fill: (...args: unknown[]) => log("fill", args),
    fillRect: (...args: number[]) => log("fillRect", args),
    clearRect: (...args: number[]) => log("clearRect", args),
    getImageData: (...args: number[]) => {
      log("getImageData", args);
      return { data: new Uint8ClampedArray(sideDevicePx * sideDevicePx * 4) };
    },
  } satisfies LandoltDrawContext;
  return { ctx, calls };
}

describe("drawLandoltTarget (E7)", () => {
  it("crowded C of 50 CSS px: 90 CSS px canvas, C at 20, measured before any bar, top bar 20..70 x 0..10", () => {
    const dpr = 2;
    const sideCssPx = landoltTargetSideCssPx(50, true);
    expect(sideCssPx).toBe(90);
    const sideDevicePx = landoltCanvasSideDevicePx(sideCssPx, dpr);
    expect(sideDevicePx).toBe(180);

    const { ctx, calls } = recorder(sideDevicePx);
    drawLandoltTarget(ctx, { direction: "up", dpr, letterHeightCssPx: 50, crowded: true, sideDevicePx });

    const measureAt = calls.findIndex((call) => call.name === "getImageData");
    const barFills = calls
      .map((call, index) => ({ call, index }))
      .filter(({ call }) => call.name === "fillRect" && call.fillStyle === "#000000");
    expect(measureAt).toBeGreaterThan(-1);
    expect(barFills).toHaveLength(4);
    expect(measureAt).toBeLessThan(barFills[0]!.index);
    // The C is filled before the measurement, offset 2/5 of its size.
    expect(calls.findIndex((call) => call.name === "fill")).toBeLessThan(measureAt);
    expect(calls.find((call) => call.name === "translate")?.args).toEqual([20, 20]);
    expect(calls[measureAt]!.args).toEqual([0, 0, 180, 180]);

    // Bars are drawn in CSS px under the device-pixel transform.
    for (const { call } of barFills) {
      expect(call.transform).toEqual([dpr, 0, 0, dpr, 0, 0]);
      expect(call.composite).toBe("source-over");
    }
    expect(barFills.map(({ call }) => call.args)).toEqual([
      [20, 0, 50, 10],
      [20, 80, 50, 10],
      [0, 20, 10, 50],
      [80, 20, 10, 50],
    ]);

    // White goes behind last.
    const last = calls.filter((call) => call.name === "fillRect").at(-1)!;
    expect(last.fillStyle).toBe("#ffffff");
    expect(last.composite).toBe("destination-over");
    expect(last.args).toEqual([0, 0, 180, 180]);
  });

  it("isolated: canvas is the C's size, C at the origin, no bars", () => {
    expect(landoltTargetSideCssPx(50, false)).toBe(50);
    const sideDevicePx = landoltCanvasSideDevicePx(50, 2);
    const { ctx, calls } = recorder(sideDevicePx);
    drawLandoltTarget(ctx, { direction: "left", dpr: 2, letterHeightCssPx: 50, crowded: false, sideDevicePx });
    expect(calls.find((call) => call.name === "translate")?.args).toEqual([0, 0]);
    const fillRects = calls.filter((call) => call.name === "fillRect");
    expect(fillRects).toHaveLength(1);
    expect(fillRects[0]!.fillStyle).toBe("#ffffff");
  });

  it("rounds only the backing store, with the same rule for both", () => {
    expect(landoltCanvasSideDevicePx(landoltTargetSideCssPx(33.3, true), 1.5)).toBe(Math.round(59.94 * 1.5));
    expect(landoltCanvasSideDevicePx(0.1, 1)).toBe(1);
  });
});

describe("landoltCOffsetCssPx and the shared crowded multiple (L4)", () => {
  it("is 0 for the C alone and 2/5 of the C inside its bars", () => {
    expect(landoltCOffsetCssPx(50, false)).toBe(0);
    expect(landoltCOffsetCssPx(50, true)).toBe(20);
    expect(landoltCOffsetCssPx(10, true)).toBe(4);
  });

  it("the crowded target side is the C times LANDOLT_CROWDED_SIZE_MULTIPLE (9/5)", () => {
    expect(LANDOLT_CROWDED_SIZE_MULTIPLE).toBe(9 / 5);
    expect(landoltTargetSideCssPx(33.3, true)).toBe(33.3 * LANDOLT_CROWDED_SIZE_MULTIPLE);
  });
});

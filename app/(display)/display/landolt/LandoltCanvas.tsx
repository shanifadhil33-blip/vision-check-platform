"use client";

import { useEffect, useRef } from "react";
import { mmToCssPx } from "@/lib/calibration";
import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import type { InkBounds } from "@/lib/acuity/measure";
import type { LandoltDirection } from "@/lib/acuity/landoltStaircase";
import {
  drawLandoltTarget,
  landoltCanvasSideDevicePx,
  landoltTargetSideCssPx,
  type LandoltReadBack,
} from "@/app/(display)/display/_render/landoltFill";

/**
 * What the canvas drew, read back after drawing. The trial index, direction
 * and step are the props the C was drawn from, so the controller can check
 * they are the values it is about to save.
 */
export type LandoltMeasurement = {
  drawnTrialIndex: number;
  drawnDirection: LandoltDirection;
  drawnStepIndex: number;
  /** The crowded prop the target was drawn with: true when the four bars went on. */
  drawnCrowded: boolean;
  /** The C alone, measured before any bar is drawn. */
  inkBounds: InkBounds | null;
  canvasWidthDevicePx: number;
  canvasHeightDevicePx: number;
};

type LandoltCanvasProps = {
  trialIndex: number;
  direction: LandoltDirection;
  stepIndex: number;
  distanceMm: number;
  cssPxPerMm: number;
  devicePixelRatio: number;
  /** Four bars around the C (landoltShape.ts). Left out: the C alone, as before. */
  crowded?: boolean;
  onMeasured?: ((measurement: LandoltMeasurement) => void) | undefined;
  /** Size check page only: the drawn alpha values (drawLandoltTarget). The test page passes none. */
  onReadBack?: LandoltReadBack | undefined;
};

/**
 * One Landolt C on white, alone or inside its four bars. Box height = letterHeightMmForLogMar at the
 * step and distance, then mm to CSS px from the calibration, then CSS px to
 * device px by the pixel ratio, exactly as the letters. A crowded canvas is
 * 9/5 of that box on each side, with the C centred in it.
 */
export function LandoltCanvas({
  trialIndex,
  direction,
  stepIndex,
  distanceMm,
  cssPxPerMm,
  devicePixelRatio,
  crowded = false,
  onMeasured,
  onReadBack,
}: LandoltCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const letterHeightMm = letterHeightMmForLogMar(stepIndex / 10, distanceMm);
  const letterHeightCssPx = mmToCssPx(letterHeightMm, cssPxPerMm);
  const targetSideCssPx = landoltTargetSideCssPx(letterHeightCssPx, crowded);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return;
    }

    const dpr = devicePixelRatio;
    const sideDevicePx = landoltCanvasSideDevicePx(targetSideCssPx, dpr);
    const widthDevicePx = sideDevicePx;
    const heightDevicePx = sideDevicePx;
    canvas.width = widthDevicePx;
    canvas.height = heightDevicePx;
    canvas.style.width = `${targetSideCssPx}px`;
    canvas.style.height = `${targetSideCssPx}px`;

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx === null) {
      return;
    }

    // Draws the C, measures it, then the bars (crowded only), then the white behind.
    const inkBounds = drawLandoltTarget(ctx, {
      direction,
      dpr,
      letterHeightCssPx,
      crowded,
      sideDevicePx,
      ...(onReadBack === undefined ? {} : { onReadBack }),
    });

    onMeasured?.({
      drawnTrialIndex: trialIndex,
      drawnDirection: direction,
      drawnStepIndex: stepIndex,
      drawnCrowded: crowded,
      inkBounds,
      canvasWidthDevicePx: widthDevicePx,
      canvasHeightDevicePx: heightDevicePx,
    });
  }, [
    trialIndex,
    direction,
    stepIndex,
    letterHeightCssPx,
    targetSideCssPx,
    crowded,
    devicePixelRatio,
    onMeasured,
    onReadBack,
  ]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Landolt C"
      style={{
        display: "block",
        backgroundColor: "#ffffff",
        width: `${targetSideCssPx}px`,
        height: `${targetSideCssPx}px`,
      }}
    />
  );
}

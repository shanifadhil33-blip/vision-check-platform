"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { mmToCssPx, pixelPitchMm } from "@/lib/calibration";
import { zoomSignal } from "@/lib/calibration/zoomSignal";
import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import { customerLabelForStep } from "@/lib/acuity/resultLabel";
import { C_FINEST_STEP_INDEX } from "@/lib/acuity/landoltStaircase";
import { landoltTestFormat } from "@/lib/acuity/landoltRun";
import {
  measureLandoltBars,
  measureLandoltC,
  pixelAlignment,
  type LandoltBarsMeasurement,
  type LandoltCMeasurement,
  type PixelAlignment,
} from "@/lib/acuity/landoltMeasure";
import {
  COARSEST_TESTED_STEP_INDEX,
  FINEST_TESTED_STEP_INDEX,
  computeTestLevels,
  type LevelLimit,
} from "@/lib/acuity/testLevels";
import {
  DRAWN_FROM_PIXELS_NOTE,
  DRAWN_SECTION_HEADING,
  DRAWN_TABLE_COLUMNS,
  LANDOLT_DRAWN_TERMS,
  LANDOLT_BAR_DRAWN_TERMS,
  MAGNIFIED_CAPTION,
  MAGNIFIED_GRID_MIN_DEVICE_PX,
  MAGNIFIED_MARGIN_SQUARES,
  MAGNIFIED_TARGET_DEVICE_PX,
  SCREEN_RESOLUTION_NOTE,
  barsSwitchNotice,
  devicePxMmText,
  differenceCellText,
  drawnCellText,
  keepRectIfUnchanged,
  landoltDrawnRows,
  landoltMeasuredCopyLines,
  landoltPixelLines,
  landoltReservedTargetCssPx,
  magnifiedCanvasSideDevicePx,
  magnifiedCaption,
  magnifiedPixelSize,
  showsScreenResolutionNote,
  sizeCheckLabelForStep,
  sizeCheckStepIndicesDescending,
  withLandoltMeasured,
  SIZE_CHECK_AREA_MARGIN_CSS_PX,
  SIZE_CHECK_DISTANCES_MM,
  distanceText,
  drawnValueText,
  formatLogMar,
  formatMm,
  labelGeometryText,
  screenPixelSizeText,
  SIZE_CHECK_LETTER_LABELS,
  sizeCheckAreaHeightCssPx,
  sizeCheckCopyText,
  sizeCheckFormat,
  sizeCheckIntro,
  sizeCheckRingValues,
  sizeCheckStep,
  sizeValues,
  shouldIgnorePointer,
  type SizeCheckDistanceMm,
  type SizeCheckLetter,
} from "@/lib/acuity/sizeCheck";
import { TripletCanvas } from "../../test/TripletCanvas";
import type { OptotypeMeasurement } from "../../optotype/OptotypeCanvas";
import { LandoltCanvas, type LandoltMeasurement } from "../../landolt/LandoltCanvas";
import {
  landoltCOffsetCssPx,
  landoltTargetSideCssPx,
  type LandoltReadBackStage,
} from "../../_render/landoltFill";
import { useCalibration } from "../../calibrate/useCalibration";

const DEFAULT_DISTANCE_MM: SizeCheckDistanceMm = 3000;
const DEFAULT_LETTER: SizeCheckLetter = "H";
const LETTERS: readonly SizeCheckLetter[] = ["H", "Z", "landolt"];
const MEASURING_DELAY_MS = 300;
const COPIED_DURATION_MS = 2000;

const SIZE_STEP_INDICES_DESCENDING: readonly number[] = Array.from(
  { length: COARSEST_TESTED_STEP_INDEX - FINEST_TESTED_STEP_INDEX + 1 },
  (_, offset) => COARSEST_TESTED_STEP_INDEX - offset,
);
/** The C reaches 6/3 (C_FINEST_STEP_INDEX); the letter list above is unchanged. */
const LANDOLT_SIZE_STEP_INDICES_DESCENDING: readonly number[] =
  sizeCheckStepIndicesDescending("landolt");

const MAIN_CLASS =
  "mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-10";
const BODY_CLASS = "text-base leading-relaxed text-neutral-300";
const HEADING_CLASS = "text-2xl font-semibold text-neutral-100";
const BUTTON_CLASS =
  "rounded bg-sky-600 px-4 py-3 text-base font-medium text-white hover:bg-sky-500";
const LINK_CLASS = "text-sky-400 underline underline-offset-4 hover:text-sky-300";
const OPTION_BASE_CLASS =
  "min-h-11 min-w-11 rounded border px-4 py-2 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";
const OPTION_SELECTED_CLASS = "border-sky-300 bg-sky-600 text-white ring-2 ring-sky-300";
const OPTION_IDLE_CLASS =
  "border-neutral-600 bg-neutral-900 text-neutral-100 hover:bg-neutral-800";
const OPTION_DISABLED_CLASS =
  "cursor-not-allowed border-neutral-800 bg-neutral-950 text-neutral-600";

const HEADING = "Letter size check";
const CHECK_LINK = "Screen drawing check";
const MEASURING = "Measuring\u2026";
const NOT_SET_UP =
  "This screen isn\u2019t set up, so true millimetres can\u2019t be shown. Set up your screen first.";
const SET_UP_LINK = "Set up your screen";
const ZOOM_WARNING =
  "Your browser zoom isn\u2019t at 100%. Reset it to 100% (press Ctrl+0, or Cmd+0 on a Mac) and close any side panel.";
const DISTANCE_GROUP = "Test distance";
const LETTER_GROUP = "Letter";
const IGNORE_TOUCHES = "Ignore touches while measuring";
const IGNORE_TOUCHES_HINT = "Mouse and keyboard still work.";
const SIZE_GROUP = "Size";
const GREYED_NOTE =
  "Sizes that don\u2019t fit this window at this distance are greyed out.";
const NO_SIZES_FIT =
  "No test sizes fit this window at this distance. Make the browser window full size, or choose the other distance.";
const COPY_BUTTON = "Copy values";
const COPIED_BUTTON = "Copied";
const COPY_FAILED =
  "Couldn\u2019t copy. Select the text below and copy it instead.";
const VALUES_LABEL = "Values text";
const SHOW_BARS = "Show bars (crowded C)";
const MAGNIFIED_LABEL = "Magnified pixels of the drawn C";

type CopyState = "idle" | "copied" | "failed";

type ScreenInputs = {
  cssPxPerMm: number;
  devicePixelRatio: number;
  viewportWidthCssPx: number;
  viewportHeightCssPx: number;
  userAgent: string;
};

/** Landolt C only: the drawable sizes and what limits the fine end, as the C test computes them. */
function landoltLevelsFor(
  distanceMm: SizeCheckDistanceMm,
  screen: ScreenInputs,
  showBars: boolean,
): { stepIndices: number[]; finestLimitedBy: LevelLimit | null } {
  try {
    const levels = computeTestLevels({
      distanceMm,
      pixelPitchMm: pixelPitchMm(screen.cssPxPerMm, screen.devicePixelRatio),
      cssPxPerMm: screen.cssPxPerMm,
      viewportWidthCssPx: screen.viewportWidthCssPx,
      viewportHeightCssPx: screen.viewportHeightCssPx,
      format: landoltTestFormat(showBars ? "crowded" : "isolated"),
      finestStepIndex: C_FINEST_STEP_INDEX,
    });
    return { stepIndices: levels.stepIndices, finestLimitedBy: levels.finestLimitedBy };
  } catch {
    return { stepIndices: [], finestLimitedBy: null };
  }
}

function drawableStepIndicesFor(
  distanceMm: SizeCheckDistanceMm,
  screen: ScreenInputs,
  letter: SizeCheckLetter,
  showBars: boolean,
): number[] {
  if (letter === "landolt") {
    return landoltLevelsFor(distanceMm, screen, showBars).stepIndices;
  }
  try {
    return computeTestLevels({
      distanceMm,
      pixelPitchMm: pixelPitchMm(screen.cssPxPerMm, screen.devicePixelRatio),
      cssPxPerMm: screen.cssPxPerMm,
      viewportWidthCssPx: screen.viewportWidthCssPx,
      viewportHeightCssPx: screen.viewportHeightCssPx,
      format: sizeCheckFormat(letter),
    }).stepIndices;
  } catch {
    return [];
  }
}

function optionClass(selected: boolean, disabled: boolean): string {
  if (disabled) {
    return `${OPTION_BASE_CLASS} ${OPTION_DISABLED_CLASS}`;
  }
  return `${OPTION_BASE_CLASS} ${selected ? OPTION_SELECTED_CLASS : OPTION_IDLE_CLASS}`;
}

function OptionGroup({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p id={id} className={BODY_CLASS}>
        {label}
      </p>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2">
        {children}
      </div>
    </div>
  );
}

function ValueRow({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 border-b border-neutral-800 py-2">
      <dt className="text-sm text-neutral-400">{term}</dt>
      <dd className="text-base tabular-nums text-neutral-100">{value}</dd>
    </div>
  );
}

/** Both read-backs of one drawing, alpha only, one value per pixel. */
type ReadBack = {
  key: string;
  widthDevicePx: number;
  heightDevicePx: number;
  cAlpha: Uint8ClampedArray | null;
  targetAlpha: Uint8ClampedArray | null;
};

type DrawnMeasurements = {
  c: LandoltCMeasurement;
  bars: LandoltBarsMeasurement | null;
};

type CanvasRect = { key: string; leftCssPx: number; topCssPx: number };

/** Space kept for the header row plus six rows, so turning bars on or off doesn't move the page. */
const DRAWN_TABLE_MIN_HEIGHT_CSS_PX = 7 * 41;
/** Space kept for the five lines under the table at a narrow width. */
const DRAWN_LINES_MIN_HEIGHT_CSS_PX = 220;

function DrawnSection({
  cssPxPerMm,
  devicePixelRatio,
  showBars,
  letterHeightMm,
  measurements,
  alignment,
}: {
  cssPxPerMm: number;
  devicePixelRatio: number;
  showBars: boolean;
  letterHeightMm: number;
  measurements: DrawnMeasurements | null;
  alignment: PixelAlignment | null;
}) {
  const rows =
    measurements === null
      ? null
      : landoltDrawnRows({
          letterHeightMm,
          cssPxPerMm,
          devicePixelRatio,
          c: measurements.c,
          bars: measurements.bars,
        });
  const placeholderTerms = showBars
    ? [...LANDOLT_DRAWN_TERMS, ...LANDOLT_BAR_DRAWN_TERMS]
    : [...LANDOLT_DRAWN_TERMS];
  const lines =
    measurements === null || alignment === null
      ? null
      : [...landoltPixelLines(measurements.c, alignment), DRAWN_FROM_PIXELS_NOTE];
  const cellClass = "py-2 pr-3 align-top";
  return (
    <section className="flex flex-col gap-3" aria-labelledby="size-check-drawn-heading">
      <h2 id="size-check-drawn-heading" className="text-xl font-semibold text-neutral-100">
        {DRAWN_SECTION_HEADING}
      </h2>
      <div className="overflow-x-auto" style={{ minHeight: `${DRAWN_TABLE_MIN_HEIGHT_CSS_PX}px` }}>
        <table className="w-full border-collapse text-left text-sm tabular-nums text-neutral-100">
          <thead>
            <tr className="border-b border-neutral-700 text-neutral-400">
              <td className={cellClass} />
              {DRAWN_TABLE_COLUMNS.map((column) => (
                <th key={column} scope="col" className={`${cellClass} font-normal`}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows === null
              ? placeholderTerms.map((term) => (
                  <tr key={term} className="border-b border-neutral-800">
                    <th scope="row" className={`${cellClass} font-normal text-neutral-400`}>
                      {term}
                    </th>
                    <td className={`${cellClass} text-neutral-500`} colSpan={3}>
                      {MEASURING}
                    </td>
                  </tr>
                ))
              : rows.map((row) => (
                  <tr key={row.term} className="border-b border-neutral-800">
                    <th scope="row" className={`${cellClass} font-normal text-neutral-400`}>
                      {row.term}
                    </th>
                    <td className={cellClass}>
                      {devicePxMmText(row.askedDevicePx, cssPxPerMm, devicePixelRatio)}
                    </td>
                    <td className={cellClass}>{drawnCellText(row, cssPxPerMm, devicePixelRatio)}</td>
                    <td className={cellClass}>{differenceCellText(row)}</td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      <div
        className="flex flex-col gap-2 text-sm leading-relaxed text-neutral-300"
        style={{ minHeight: `${DRAWN_LINES_MIN_HEIGHT_CSS_PX}px` }}
      >
        {lines === null ? (
          <p className="text-neutral-500">{MEASURING}</p>
        ) : (
          lines.map((line) => <p key={line}>{line}</p>)
        )}
      </div>
    </section>
  );
}

/**
 * The drawn pixels, each as an N x N square of screen pixels, nearest
 * neighbour, grey as drawn on white, and the asked-for outer square in red.
 * A margin of MAGNIFIED_MARGIN_SQUARES empty squares on every side keeps the
 * whole red outline in view when it reaches past the drawn pixels.
 */
function MagnifiedPixels({
  alpha,
  sideDevicePx,
  devicePixelRatio,
  outlineOriginDevicePx,
  outlineSideDevicePx,
}: {
  alpha: Uint8ClampedArray | null;
  sideDevicePx: number | null;
  devicePixelRatio: number;
  outlineOriginDevicePx: number;
  outlineSideDevicePx: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reservedSideCssPx = MAGNIFIED_TARGET_DEVICE_PX / devicePixelRatio;
  // Until the pixels arrive the square size is unknown, so the usual caption shows.
  const caption =
    sideDevicePx === null ? MAGNIFIED_CAPTION : magnifiedCaption(magnifiedPixelSize(sideDevicePx));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || alpha === null || sideDevicePx === null) {
      return;
    }
    const squareDevicePx = magnifiedPixelSize(sideDevicePx);
    const canvasSideDevicePx = magnifiedCanvasSideDevicePx({
      sideDevicePx,
      outlineOriginDevicePx,
      outlineSideDevicePx,
      squareDevicePx,
    });
    // The drawn pixels and the outline both start this far in from the canvas edge.
    const marginDevicePx = MAGNIFIED_MARGIN_SQUARES * squareDevicePx;
    const pixelsSideDevicePx = sideDevicePx * squareDevicePx;
    canvas.width = canvasSideDevicePx;
    canvas.height = canvasSideDevicePx;
    canvas.style.width = `${canvasSideDevicePx / devicePixelRatio}px`;
    canvas.style.height = `${canvasSideDevicePx / devicePixelRatio}px`;
    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      return;
    }
    // The margin stays transparent, so the edge of the drawn canvas shows against the dark box.
    const image = ctx.createImageData(pixelsSideDevicePx, pixelsSideDevicePx);
    for (let y = 0; y < pixelsSideDevicePx; y += 1) {
      const sourceRowStart = Math.floor(y / squareDevicePx) * sideDevicePx;
      for (let x = 0; x < pixelsSideDevicePx; x += 1) {
        // Black ink at this alpha over white, as the screen shows it.
        const grey = 255 - (alpha[sourceRowStart + Math.floor(x / squareDevicePx)] ?? 0);
        const offset = (y * pixelsSideDevicePx + x) * 4;
        image.data[offset] = grey;
        image.data[offset + 1] = grey;
        image.data[offset + 2] = grey;
        image.data[offset + 3] = 255;
      }
    }
    ctx.clearRect(0, 0, canvasSideDevicePx, canvasSideDevicePx);
    ctx.putImageData(image, marginDevicePx, marginDevicePx);

    if (squareDevicePx >= MAGNIFIED_GRID_MIN_DEVICE_PX) {
      ctx.fillStyle = "rgba(128, 128, 128, 0.45)";
      for (let index = 1; index < sideDevicePx; index += 1) {
        ctx.fillRect(marginDevicePx + index * squareDevicePx, marginDevicePx, 1, pixelsSideDevicePx);
        ctx.fillRect(marginDevicePx, marginDevicePx + index * squareDevicePx, pixelsSideDevicePx, 1);
      }
    }

    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 1;
    ctx.strokeRect(
      marginDevicePx + outlineOriginDevicePx * squareDevicePx,
      marginDevicePx + outlineOriginDevicePx * squareDevicePx,
      outlineSideDevicePx * squareDevicePx,
      outlineSideDevicePx * squareDevicePx,
    );
  }, [alpha, sideDevicePx, devicePixelRatio, outlineOriginDevicePx, outlineSideDevicePx]);

  return (
    <figure className="flex flex-col gap-2">
      <div
        className="flex items-center justify-center overflow-x-auto bg-neutral-900"
        style={{ minHeight: `${reservedSideCssPx}px` }}
      >
        {alpha === null ? (
          <p className="text-sm text-neutral-500">{MEASURING}</p>
        ) : (
          <canvas ref={canvasRef} role="img" aria-label={MAGNIFIED_LABEL} style={{ display: "block" }} />
        )}
      </div>
      <figcaption className="text-sm text-neutral-400">{caption}</figcaption>
    </figure>
  );
}

export default function SizeCheckClient() {
  const { ready, calibration, validity, deviceContext, outerWidthCssPx } = useCalibration();
  const [measuringDelayPassed, setMeasuringDelayPassed] = useState(false);
  const [distanceMm, setDistanceMm] = useState<SizeCheckDistanceMm>(DEFAULT_DISTANCE_MM);
  const [letter, setLetter] = useState<SizeCheckLetter>(DEFAULT_LETTER);
  const [preferredStepIndex, setPreferredStepIndex] = useState<number | null>(null);
  const [measurement, setMeasurement] = useState<{
    key: string;
    inkHeightDevicePx: number;
  } | null>(null);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [ignoreTouches, setIgnoreTouches] = useState(false);
  const [showBars, setShowBars] = useState(false);
  const [readBack, setReadBack] = useState<ReadBack | null>(null);
  const [canvasRect, setCanvasRect] = useState<CanvasRect | null>(null);
  // Landolt C only: set when turning the bars on moved the size; cleared by the next size or option change.
  const [barsNotice, setBarsNotice] = useState<string | null>(null);
  const landoltWrapperRef = useRef<HTMLDivElement>(null);
  const [dateIso] = useState(() =>
    typeof window === "undefined" ? "" : new Date().toISOString().slice(0, 10),
  );
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setMeasuringDelayPassed(true);
    }, MEASURING_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!ignoreTouches) {
      return;
    }
    let lastPointerType: string | null = null;
    let lastPointerDownTimeStampMs: number | null = null;

    const stop = (event: Event): void => {
      event.stopPropagation();
      event.preventDefault();
    };
    const handlePointerDown = (event: PointerEvent): void => {
      lastPointerType = event.pointerType;
      lastPointerDownTimeStampMs = event.timeStamp;
      if (
        shouldIgnorePointer({
          ignoring: true,
          eventPointerType: event.pointerType,
          lastPointerType: null,
          msSinceLastPointerDown: null,
        })
      ) {
        stop(event);
      }
    };
    const handleClick = (event: MouseEvent): void => {
      if (
        shouldIgnorePointer({
          ignoring: true,
          eventPointerType: event instanceof PointerEvent ? event.pointerType : null,
          lastPointerType,
          msSinceLastPointerDown:
            lastPointerDownTimeStampMs === null
              ? null
              : event.timeStamp - lastPointerDownTimeStampMs,
        })
      ) {
        stop(event);
      }
    };
    const handleTouchStart = (event: TouchEvent): void => {
      event.preventDefault();
    };

    window.addEventListener("pointerdown", handlePointerDown, { capture: true });
    window.addEventListener("click", handleClick, { capture: true });
    // Window touch listeners default to passive in some browsers, which would ignore preventDefault.
    window.addEventListener("touchstart", handleTouchStart, { capture: true, passive: false });
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      window.removeEventListener("click", handleClick, { capture: true });
      window.removeEventListener("touchstart", handleTouchStart, { capture: true });
    };
  }, [ignoreTouches]);

  const setUpCalibration = calibration !== null && validity?.ok === true ? calibration : null;
  const zoomState =
    deviceContext !== null && outerWidthCssPx !== null
      ? zoomSignal(outerWidthCssPx, deviceContext.viewportWidthCssPx).state
      : "unknown";

  // The only gate for drawing: every size, value and the canvas read from this object.
  const screen: ScreenInputs | null =
    setUpCalibration !== null && deviceContext !== null && zoomState !== "not-default"
      ? {
          cssPxPerMm: setUpCalibration.cssPxPerMm,
          devicePixelRatio: setUpCalibration.devicePixelRatio,
          viewportWidthCssPx: deviceContext.viewportWidthCssPx,
          viewportHeightCssPx: deviceContext.viewportHeightCssPx,
          userAgent: deviceContext.userAgent,
        }
      : null;

  const drawableStepIndices =
    screen === null ? [] : drawableStepIndicesFor(distanceMm, screen, letter, showBars);
  const stepIndex = sizeCheckStep(preferredStepIndex, drawableStepIndices);
  const values =
    stepIndex === null
      ? null
      : letter === "landolt"
        ? sizeValues(stepIndex, distanceMm, sizeCheckLabelForStep("landolt"))
        : sizeValues(stepIndex, distanceMm);
  const measureKey =
    screen === null || values === null
      ? null
      : [distanceMm, values.stepIndex, letter, screen.cssPxPerMm, screen.devicePixelRatio].join(
          "|",
        );

  const handleMeasured = useCallback(
    (result: OptotypeMeasurement) => {
      if (measureKey === null) {
        return;
      }
      setMeasurement({
        key: measureKey,
        inkHeightDevicePx: result.inkBounds === null ? 0 : result.inkBounds.heightPx,
      });
    },
    [measureKey],
  );

  const handleLandoltMeasured = useCallback(
    (result: LandoltMeasurement) => {
      if (measureKey === null) {
        return;
      }
      setMeasurement({
        key: measureKey,
        inkHeightDevicePx: result.inkBounds === null ? 0 : result.inkBounds.heightPx,
      });
    },
    [measureKey],
  );

  // Read-back key: the measure key plus the bars switch, so a stale drawing is never shown.
  const readBackKey =
    measureKey === null || letter !== "landolt"
      ? null
      : `${measureKey}|${showBars ? "bars" : "alone"}`;

  const handleLandoltReadBack = useCallback(
    (
      stage: LandoltReadBackStage,
      alpha: Uint8ClampedArray,
      widthDevicePx: number,
      heightDevicePx: number,
    ) => {
      if (readBackKey === null) {
        return;
      }
      setReadBack((previous) => {
        const base: ReadBack =
          previous !== null &&
          previous.key === readBackKey &&
          previous.widthDevicePx === widthDevicePx &&
          previous.heightDevicePx === heightDevicePx
            ? previous
            : { key: readBackKey, widthDevicePx, heightDevicePx, cAlpha: null, targetAlpha: null };
        return stage === "c" ? { ...base, cAlpha: alpha } : { ...base, targetAlpha: alpha };
      });
    },
    [readBackKey],
  );

  // Where the canvas sits on screen, for the pixel grid offset. Read after each drawing,
  // and again on scroll and resize, since both move it against the screen's pixels.
  useLayoutEffect(() => {
    if (readBackKey === null) {
      return;
    }
    let frame: number | null = null;
    const read = (): void => {
      frame = null;
      const canvas = landoltWrapperRef.current?.querySelector("canvas");
      if (canvas === null || canvas === undefined) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const next = { key: readBackKey, leftCssPx: rect.left, topCssPx: rect.top };
      setCanvasRect((previous) => keepRectIfUnchanged(previous, next));
    };
    const schedule = (): void => {
      if (frame === null) {
        frame = requestAnimationFrame(read);
      }
    };
    read();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [readBackKey]);

  if (!ready || deviceContext === null) {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <main className={MAIN_CLASS}>
          <h1 className={HEADING_CLASS}>{HEADING}</h1>
          {measuringDelayPassed && <p className={BODY_CLASS}>{MEASURING}</p>}
        </main>
      </div>
    );
  }

  if (setUpCalibration === null) {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <main className={MAIN_CLASS}>
          <h1 className={HEADING_CLASS}>{HEADING}</h1>
          <p className={BODY_CLASS}>{NOT_SET_UP}</p>
          <Link href="/display/calibrate" className={LINK_CLASS}>
            {SET_UP_LINK}
          </Link>
        </main>
      </div>
    );
  }

  if (zoomState === "not-default" || screen === null) {
    return (
      <div className="flex min-h-full flex-1 flex-col">
        <main className={MAIN_CLASS}>
          <h1 className={HEADING_CLASS}>{HEADING}</h1>
          <p className={BODY_CLASS} aria-live="polite">
            {ZOOM_WARNING}
          </p>
        </main>
      </div>
    );
  }

  const inkHeightDevicePx =
    measurement !== null && measurement.key === measureKey ? measurement.inkHeightDevicePx : null;
  const sizeStepIndices =
    letter === "landolt" ? LANDOLT_SIZE_STEP_INDICES_DESCENDING : SIZE_STEP_INDICES_DESCENDING;
  const anyDisabled = drawableStepIndices.length < sizeStepIndices.length;
  const largestLetterCssPx = (stepIndices: readonly number[]): number | null =>
    stepIndices.length === 0
      ? null
      : mmToCssPx(
          letterHeightMmForLogMar(Math.max(...stepIndices) / 10, distanceMm),
          screen.cssPxPerMm,
        );
  // Landolt C: the same height with bars on or off, so the switch never moves the page.
  const isolatedLevels = letter === "landolt" ? landoltLevelsFor(distanceMm, screen, false) : null;
  const crowdedLevels = letter === "landolt" ? landoltLevelsFor(distanceMm, screen, true) : null;
  const areaMinHeightCssPx =
    drawableStepIndices.length === 0
      ? 0
      : sizeCheckAreaHeightCssPx(
          isolatedLevels !== null && crowdedLevels !== null
            ? landoltReservedTargetCssPx({
                largestIsolatedLetterCssPx: largestLetterCssPx(isolatedLevels.stepIndices),
                largestCrowdedLetterCssPx: largestLetterCssPx(crowdedLevels.stepIndices),
              })
            : (largestLetterCssPx(drawableStepIndices) ?? 0),
        );
  const finestLimitedBy = showBars
    ? (crowdedLevels?.finestLimitedBy ?? null)
    : (isolatedLevels?.finestLimitedBy ?? null);
  const baseCopyText =
    values === null
      ? ""
      : sizeCheckCopyText({
          values,
          distanceMm,
          letter,
          drawnDevicePx: inkHeightDevicePx,
          cssPxPerMm: screen.cssPxPerMm,
          devicePixelRatio: screen.devicePixelRatio,
          dateIso,
          userAgent: screen.userAgent,
        });

  const chooseDistance = (nextDistanceMm: SizeCheckDistanceMm): void => {
    if (nextDistanceMm === distanceMm) {
      return;
    }
    setBarsNotice(null);
    setDistanceMm(nextDistanceMm);
    setPreferredStepIndex(
      sizeCheckStep(stepIndex, drawableStepIndicesFor(nextDistanceMm, screen, letter, showBars)),
    );
  };

  const chooseLetter = (nextLetter: SizeCheckLetter): void => {
    if (nextLetter === letter) {
      return;
    }
    setBarsNotice(null);
    setLetter(nextLetter);
    setPreferredStepIndex(
      sizeCheckStep(stepIndex, drawableStepIndicesFor(distanceMm, screen, nextLetter, showBars)),
    );
  };

  const chooseShowBars = (nextShowBars: boolean): void => {
    const nextStepIndex = sizeCheckStep(
      stepIndex,
      drawableStepIndicesFor(distanceMm, screen, letter, nextShowBars),
    );
    setShowBars(nextShowBars);
    setPreferredStepIndex(nextStepIndex);
    setBarsNotice(
      barsSwitchNotice({
        askedStepIndex: stepIndex,
        shownStepIndex: nextStepIndex,
        showBars: nextShowBars,
        labelForStep: sizeCheckLabelForStep("landolt"),
      }),
    );
  };

  const chooseSize = (nextStepIndex: number): void => {
    setBarsNotice(null);
    setPreferredStepIndex(nextStepIndex);
  };

  // Landolt only: where the C was asked to be, in device px of the canvas. These choose which
  // row and column are read and place the red outline; every Drawn value comes from the alpha.
  const askedLetterHeightDevicePx =
    values === null ? 0 : values.heightMm * screen.cssPxPerMm * screen.devicePixelRatio;
  const askedLetterHeightCssPx = values === null ? 0 : mmToCssPx(values.heightMm, screen.cssPxPerMm);
  // Where the C's own box starts inside the target: 0 alone, 2/5 of the C with bars, as drawn.
  const askedCOffsetCssPx = landoltCOffsetCssPx(askedLetterHeightCssPx, showBars);
  const askedCOriginDevicePx = askedCOffsetCssPx * screen.devicePixelRatio;
  const askedCentreDevicePx = askedCOriginDevicePx + askedLetterHeightDevicePx / 2;
  const currentReadBack =
    readBack !== null && readBack.key === readBackKey ? readBack : null;
  const drawnMeasurements: DrawnMeasurements | null =
    currentReadBack === null ||
    currentReadBack.cAlpha === null ||
    currentReadBack.targetAlpha === null
      ? null
      : {
          c: measureLandoltC(
            currentReadBack.cAlpha,
            currentReadBack.widthDevicePx,
            currentReadBack.heightDevicePx,
            {
              centreXDevicePx: askedCentreDevicePx,
              centreYDevicePx: askedCentreDevicePx,
              outerDiameterDevicePx: askedLetterHeightDevicePx,
            },
          ),
          bars: showBars
            ? measureLandoltBars(
                currentReadBack.targetAlpha,
                currentReadBack.widthDevicePx,
                currentReadBack.heightDevicePx,
                { centreXDevicePx: askedCentreDevicePx },
              )
            : null,
        };
  const alignment: PixelAlignment | null =
    values === null ||
    currentReadBack === null ||
    canvasRect === null ||
    canvasRect.key !== readBackKey
      ? null
      : pixelAlignment({
          requestedSideCssPx: landoltTargetSideCssPx(askedLetterHeightCssPx, showBars),
          letterHeightCssPx: askedLetterHeightCssPx,
          cOffsetCssPx: askedCOffsetCssPx,
          devicePixelRatio: screen.devicePixelRatio,
          backingSideDevicePx: currentReadBack.widthDevicePx,
          leftCssPx: canvasRect.leftCssPx,
          topCssPx: canvasRect.topCssPx,
        });

  const ringValues = values !== null && letter === "landolt" ? sizeCheckRingValues(values, distanceMm) : null;

  // Landolt C only, once measured: the measured rows and the four pixel lines, as on screen.
  const measuredCopyLines =
    letter !== "landolt" || values === null || drawnMeasurements === null
      ? null
      : landoltMeasuredCopyLines({
          rows: landoltDrawnRows({
            letterHeightMm: values.heightMm,
            cssPxPerMm: screen.cssPxPerMm,
            devicePixelRatio: screen.devicePixelRatio,
            c: drawnMeasurements.c,
            bars: drawnMeasurements.bars,
          }),
          pixelLines: alignment === null ? [] : landoltPixelLines(drawnMeasurements.c, alignment),
          cssPxPerMm: screen.cssPxPerMm,
          devicePixelRatio: screen.devicePixelRatio,
        });
  const copyText = withLandoltMeasured(baseCopyText, letter, measuredCopyLines);

  async function copyValues(): Promise<void> {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    try {
      if (navigator.clipboard?.writeText === undefined) {
        setCopyState("failed");
        return;
      }
      await navigator.clipboard.writeText(copyText);
      setCopyState("copied");
      copiedTimerRef.current = setTimeout(() => {
        setCopyState("idle");
        copiedTimerRef.current = null;
      }, COPIED_DURATION_MS);
    } catch {
      setCopyState("failed");
    }
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <main className={MAIN_CLASS}>
        <h1 className={HEADING_CLASS}>{HEADING}</h1>
        <p className={BODY_CLASS}>{sizeCheckIntro(letter)}</p>
        <Link href="/display/check" className={LINK_CLASS}>
          {CHECK_LINK}
        </Link>
        <OptionGroup id="size-check-distance" label={DISTANCE_GROUP}>
          {SIZE_CHECK_DISTANCES_MM.map((optionDistanceMm) => {
            const selected = optionDistanceMm === distanceMm;
            return (
              <button
                key={optionDistanceMm}
                type="button"
                aria-pressed={selected}
                className={optionClass(selected, false)}
                onClick={() => {
                  chooseDistance(optionDistanceMm);
                }}
              >
                {distanceText(optionDistanceMm)}
              </button>
            );
          })}
        </OptionGroup>
        <p className="text-2xl font-semibold text-neutral-100">
          {`Showing sizes for ${distanceText(distanceMm)}`}
        </p>
        <OptionGroup id="size-check-letter" label={LETTER_GROUP}>
          {LETTERS.map((optionLetter) => {
            const selected = optionLetter === letter;
            return (
              <button
                key={optionLetter}
                type="button"
                aria-pressed={selected}
                className={optionClass(selected, false)}
                onClick={() => {
                  chooseLetter(optionLetter);
                }}
              >
                {SIZE_CHECK_LETTER_LABELS[optionLetter]}
              </button>
            );
          })}
        </OptionGroup>
        <div className="flex flex-col gap-1">
          <label className={`flex min-h-11 cursor-pointer items-center gap-3 ${BODY_CLASS}`}>
            <input
              type="checkbox"
              checked={ignoreTouches}
              aria-describedby="size-check-ignore-touches-hint"
              className="h-5 w-5 accent-sky-600"
              onChange={(event) => {
                setIgnoreTouches(event.target.checked);
              }}
            />
            {IGNORE_TOUCHES}
          </label>
          <p id="size-check-ignore-touches-hint" className="text-sm text-neutral-400">
            {IGNORE_TOUCHES_HINT}
          </p>
        </div>
        {letter === "landolt" && (
          <div className="flex flex-col gap-1">
            <label className={`flex min-h-11 cursor-pointer items-center gap-3 ${BODY_CLASS}`}>
              <input
                type="checkbox"
                role="switch"
                checked={showBars}
                className="h-5 w-5 accent-sky-600"
                onChange={(event) => {
                  chooseShowBars(event.target.checked);
                }}
              />
              {SHOW_BARS}
            </label>
            <p className="text-sm text-amber-300" aria-live="polite">
              {barsNotice ?? ""}
            </p>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <OptionGroup id="size-check-size" label={SIZE_GROUP}>
            {sizeStepIndices.map((optionStepIndex) => {
              const disabled = !drawableStepIndices.includes(optionStepIndex);
              const selected = optionStepIndex === stepIndex;
              return (
                <button
                  key={optionStepIndex}
                  type="button"
                  aria-pressed={selected}
                  disabled={disabled}
                  className={optionClass(selected, disabled)}
                  onClick={() => {
                    chooseSize(optionStepIndex);
                  }}
                >
                  {letter === "landolt"
                    ? sizeCheckLabelForStep("landolt")(optionStepIndex)
                    : customerLabelForStep(optionStepIndex)}
                </button>
              );
            })}
          </OptionGroup>
          {anyDisabled && <p className={BODY_CLASS}>{GREYED_NOTE}</p>}
          {showsScreenResolutionNote(letter, finestLimitedBy) && (
            <p className={BODY_CLASS}>{SCREEN_RESOLUTION_NOTE}</p>
          )}
        </div>
      </main>
      {drawableStepIndices.length === 0 && (
        <div className={MAIN_CLASS}>
          <p className={BODY_CLASS}>{NO_SIZES_FIT}</p>
        </div>
      )}
      {values !== null && (
        <>
          <div
            className="flex w-full items-center justify-center bg-white"
            style={{
              minHeight: `${areaMinHeightCssPx}px`,
              paddingTop: `${SIZE_CHECK_AREA_MARGIN_CSS_PX}px`,
              paddingBottom: `${SIZE_CHECK_AREA_MARGIN_CSS_PX}px`,
              boxSizing: "border-box",
            }}
          >
            {letter === "landolt" ? (
              <div ref={landoltWrapperRef}>
                <LandoltCanvas
                  trialIndex={0}
                  direction="right"
                  stepIndex={values.stepIndex}
                  distanceMm={distanceMm}
                  cssPxPerMm={screen.cssPxPerMm}
                  devicePixelRatio={screen.devicePixelRatio}
                  crowded={showBars}
                  onMeasured={handleLandoltMeasured}
                  onReadBack={handleLandoltReadBack}
                />
              </div>
            ) : (
              <TripletCanvas
                left="D"
                target={letter}
                right="K"
                logMar={values.logMar}
                distanceMm={distanceMm}
                cssPxPerMm={screen.cssPxPerMm}
                devicePixelRatio={screen.devicePixelRatio}
                onMeasured={handleMeasured}
              />
            )}
          </div>
          <div className={MAIN_CLASS}>
            <dl className="flex flex-col">
              <ValueRow term="Snellen label" value={values.label} />
              <ValueRow term="Exact logMAR" value={formatLogMar(values.logMar)} />
              <ValueRow term="Expected letter height" value={formatMm(values.heightMm)} />
              <ValueRow term="Expected stroke width" value={formatMm(values.strokeMm)} />
              {ringValues !== null && (
                <>
                  <ValueRow term="Ring outer diameter" value={formatMm(ringValues.outerDiameterMm)} />
                  <ValueRow term="Ring width" value={formatMm(ringValues.ringWidthMm)} />
                  <ValueRow term="Gap width" value={formatMm(ringValues.gapWidthMm)} />
                </>
              )}
              <ValueRow
                term="From the rounded label (standard Snellen geometry)"
                value={labelGeometryText(values)}
              />
              <ValueRow
                term="Drawn on this screen"
                value={
                  inkHeightDevicePx === null
                    ? MEASURING
                    : drawnValueText(inkHeightDevicePx, screen.cssPxPerMm, screen.devicePixelRatio)
                }
              />
              <ValueRow
                term="Screen pixel size"
                value={screenPixelSizeText(screen.cssPxPerMm, screen.devicePixelRatio)}
              />
              <ValueRow
                term={`At ${distanceText(values.otherDistanceMm)}`}
                value={`this size is ${formatMm(values.otherHeightMm)}`}
              />
            </dl>
            <button
              type="button"
              className={BUTTON_CLASS}
              onClick={() => {
                void copyValues();
              }}
            >
              {copyState === "copied" ? COPIED_BUTTON : COPY_BUTTON}
            </button>
            <div aria-live="polite">
              {copyState === "failed" && <p className={BODY_CLASS}>{COPY_FAILED}</p>}
            </div>
            <label className={`flex flex-col gap-2 ${BODY_CLASS}`}>
              {VALUES_LABEL}
              <textarea
                readOnly
                value={copyText}
                rows={copyText.split("\n").length}
                spellCheck={false}
                className="w-full resize-y rounded border border-neutral-600 bg-neutral-950 px-3 py-2 font-mono text-sm text-neutral-100"
              />
            </label>
            {letter === "landolt" && (
              <>
                <DrawnSection
                  cssPxPerMm={screen.cssPxPerMm}
                  devicePixelRatio={screen.devicePixelRatio}
                  showBars={showBars}
                  letterHeightMm={values.heightMm}
                  measurements={drawnMeasurements}
                  alignment={alignment}
                />
                <MagnifiedPixels
                  alpha={currentReadBack === null ? null : currentReadBack.targetAlpha}
                  sideDevicePx={currentReadBack === null ? null : currentReadBack.widthDevicePx}
                  devicePixelRatio={screen.devicePixelRatio}
                  outlineOriginDevicePx={askedCOriginDevicePx}
                  outlineSideDevicePx={askedLetterHeightDevicePx}
                />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

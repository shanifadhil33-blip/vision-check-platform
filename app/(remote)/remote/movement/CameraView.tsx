"use client";

/**
 * The phone's small live camera view for movement detection: the stream the
 * marker camera already opened, shown on this phone only, with the marker's
 * outline once a frame finds it. Nothing here reads pixels, draws the video
 * to a canvas, or sends anything: the video element shows the stream and the
 * outline is four points the detection already produced.
 *
 * The box has a fixed height from the tap onwards, so nothing below it moves
 * when the marker is found or lost. The outline and stream are updated
 * straight on the elements on each frame, without a React render.
 */

import { useEffect, useRef } from "react";
import type { CameraPoint } from "@/lib/movement/vision/geometry";
import type { CameraFeed } from "./phoneMovement";

/**
 * 120 CSS px would push the five letters and Not sure below the fold on a
 * 360 x 640 screen, so the view is 96 CSS px tall (see the report).
 */
export const CAMERA_VIEW_HEIGHT_CSS_PX = 96;

/** Before the first frame: a portrait 2160 x 3840 phone frame. */
const DEFAULT_FRAME_ASPECT = 2160 / 3840;

/** View width for a frame, keeping the frame's aspect ratio; the portrait default before any frame. */
export function cameraViewWidthCssPx(
  heightCssPx: number,
  frameWidthCameraPx: number | null,
  frameHeightCameraPx: number | null,
): number {
  if (frameWidthCameraPx === null || frameHeightCameraPx === null || frameWidthCameraPx <= 0 || frameHeightCameraPx <= 0) {
    return heightCssPx * DEFAULT_FRAME_ASPECT;
  }
  return (heightCssPx * frameWidthCameraPx) / frameHeightCameraPx;
}

/** A full-frame camera point in the view box, in CSS px from its top-left. */
export function cornerInViewCssPx(
  corner: CameraPoint,
  frame: { widthCameraPx: number; heightCameraPx: number },
  view: { widthCssPx: number; heightCssPx: number },
): { xCssPx: number; yCssPx: number } {
  return {
    xCssPx: (corner.xCameraPx / frame.widthCameraPx) * view.widthCssPx,
    yCssPx: (corner.yCameraPx / frame.heightCameraPx) * view.heightCssPx,
  };
}

/** SVG polygon points for the four corners, or null when there is no outline to draw. */
export function outlinePoints(
  cornersCameraPx: readonly CameraPoint[] | null,
  frameWidthCameraPx: number | null,
  frameHeightCameraPx: number | null,
  view: { widthCssPx: number; heightCssPx: number },
): string | null {
  if (
    cornersCameraPx === null ||
    cornersCameraPx.length !== 4 ||
    frameWidthCameraPx === null ||
    frameHeightCameraPx === null ||
    frameWidthCameraPx <= 0 ||
    frameHeightCameraPx <= 0
  ) {
    return null;
  }
  const frame = { widthCameraPx: frameWidthCameraPx, heightCameraPx: frameHeightCameraPx };
  return cornersCameraPx
    .map((corner) => {
      const point = cornerInViewCssPx(corner, frame, view);
      return `${point.xCssPx},${point.yCssPx}`;
    })
    .join(" ");
}

export default function CameraView({ feed }: { feed: CameraFeed }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const outlineRef = useRef<SVGPolygonElement>(null);
  const initialWidthCssPx = cameraViewWidthCssPx(CAMERA_VIEW_HEIGHT_CSS_PX, null, null);

  useEffect(() => {
    const box = boxRef.current;
    const video = videoRef.current;
    const svg = svgRef.current;
    const outline = outlineRef.current;
    if (box === null || video === null || svg === null || outline === null) {
      return;
    }
    let shownStream: MediaStream | null = null;
    let shownWidthCssPx = initialWidthCssPx;
    let shownPoints: string | null = null;

    const update = () => {
      const frame = feed.latest();
      if (frame.stream !== shownStream) {
        shownStream = frame.stream;
        video.srcObject = frame.stream;
        if (frame.stream !== null) {
          void video.play().catch(() => undefined);
        }
      }
      const widthCssPx = cameraViewWidthCssPx(
        CAMERA_VIEW_HEIGHT_CSS_PX,
        frame.frameWidthCameraPx,
        frame.frameHeightCameraPx,
      );
      if (widthCssPx !== shownWidthCssPx) {
        // Width only, and only when the camera's aspect differs from the default: the height never changes.
        shownWidthCssPx = widthCssPx;
        box.style.width = `${widthCssPx}px`;
        svg.setAttribute("viewBox", `0 0 ${widthCssPx} ${CAMERA_VIEW_HEIGHT_CSS_PX}`);
      }
      const points = outlinePoints(frame.cornersCameraPx, frame.frameWidthCameraPx, frame.frameHeightCameraPx, {
        widthCssPx,
        heightCssPx: CAMERA_VIEW_HEIGHT_CSS_PX,
      });
      if (points !== shownPoints) {
        shownPoints = points;
        if (points === null) {
          outline.setAttribute("visibility", "hidden");
        } else {
          outline.setAttribute("points", points);
          outline.setAttribute("visibility", "visible");
        }
      }
    };

    update();
    const unsubscribe = feed.subscribe(update);
    return () => {
      unsubscribe();
      // Detaches this view only; the marker camera owns the stream and stops it.
      video.srcObject = null;
    };
  }, [feed, initialWidthCssPx]);

  return (
    <div
      ref={boxRef}
      data-camera-view=""
      aria-hidden
      className="relative mx-auto shrink-0 overflow-hidden rounded-lg bg-neutral-900"
      style={{ height: `${CAMERA_VIEW_HEIGHT_CSS_PX}px`, width: `${initialWidthCssPx}px` }}
    >
      <video ref={videoRef} muted playsInline autoPlay className="block h-full w-full object-cover" />
      <svg
        ref={svgRef}
        className="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={`0 0 ${initialWidthCssPx} ${CAMERA_VIEW_HEIGHT_CSS_PX}`}
      >
        <polygon
          ref={outlineRef}
          visibility="hidden"
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          className="stroke-emerald-400"
        />
      </svg>
    </div>
  );
}

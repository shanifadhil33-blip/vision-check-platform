/**
 * The three broadcasts the phone sends on the session channel, the one the
 * main screen sends back (marker_visibility), and the receiving side's checks
 * on what arrives. Pure: payloads in, payloads out. Broadcasts are not stored
 * and may be lost or arrive out of order.
 */

export const DISTANCE_EVENT = "distance";
export const DISTANCE_BASELINE_EVENT = "distance_baseline";
export const DISTANCE_UNAVAILABLE_EVENT = "distance_unavailable";

export const MOVEMENT_BROADCAST_EVENTS = [
  DISTANCE_EVENT,
  DISTANCE_BASELINE_EVENT,
  DISTANCE_UNAVAILABLE_EVENT,
] as const;

/** Main screen to phone: the marker was hidden on purpose, or is back. */
export const MARKER_VISIBILITY_EVENT = "marker_visibility";

/** What the phone listens for. */
export const PHONE_BROADCAST_EVENTS = [MARKER_VISIBILITY_EVENT] as const;

export type DistanceBroadcast = {
  seq: number;
  /** baseline px / current px; null when the marker was not found. */
  ratio: number | null;
  /** Refined marker side in camera px; null when not found. */
  sizePx: number | null;
  /** When the phone took the frame, ISO. */
  capturedAt: string;
  found: boolean;
};

export type BaselineBroadcast = { baselinePx: number; frames: number };

export const UNAVAILABLE_REASONS = [
  "camera_refused",
  "no_camera",
  "no_rear_camera",
  "camera_error",
  "no_marker",
  "no_baseline",
  "baseline_lost",
  "camera_changed",
] as const;

export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/**
 * Why the phone's search failed, sent with no_marker and no_baseline: the
 * latest frame size and the camera's counts since it last started.
 */
export type UnavailableDiag = {
  frame_w: number;
  frame_h: number;
  half_searches: number;
  full_searches: number;
  rough_found: number;
  refined: number;
  /** Frames read through the tracking crop; absent from phones before this field. */
  crop_attempts?: number;
  /** Of those, frames whose crop found the marker. */
  crop_found?: number;
  /** Frames whose rough corners did not refine. */
  refine_failed?: number;
};

export const UNAVAILABLE_DIAG_KEYS = [
  "frame_w",
  "frame_h",
  "half_searches",
  "full_searches",
  "rough_found",
  "refined",
] as const satisfies readonly (keyof UnavailableDiag)[];

/** Optional counts: each kept when it is a non-negative integer, dropped on its own otherwise. */
export const UNAVAILABLE_DIAG_OPTIONAL_KEYS = [
  "crop_attempts",
  "crop_found",
  "refine_failed",
] as const satisfies readonly (keyof UnavailableDiag)[];

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** diag is present only when the phone sent one and all six values are non-negative integers. */
export type UnavailableBroadcast = { reason: UnavailableReason; diag?: UnavailableDiag };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function distanceBroadcast(input: {
  seq: number;
  ratio: number | null;
  sizePx: number | null;
  capturedAtMs: number;
}): DistanceBroadcast {
  const found = input.ratio !== null && input.sizePx !== null;
  return {
    seq: input.seq,
    ratio: found ? input.ratio : null,
    sizePx: found ? input.sizePx : null,
    capturedAt: new Date(input.capturedAtMs).toISOString(),
    found,
  };
}

/** Null for anything that is not exactly a distance broadcast. */
export function parseDistanceBroadcast(value: unknown): DistanceBroadcast | null {
  if (!isRecord(value)) {
    return null;
  }
  const { seq, ratio, sizePx, capturedAt, found } = value;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    return null;
  }
  if (typeof found !== "boolean" || typeof capturedAt !== "string") {
    return null;
  }
  if (!Number.isFinite(Date.parse(capturedAt))) {
    return null;
  }
  if (found) {
    if (!isPositiveFinite(ratio) || !isPositiveFinite(sizePx)) {
      return null;
    }
    return { seq, ratio, sizePx, capturedAt, found };
  }
  if (ratio !== null || sizePx !== null) {
    return null;
  }
  return { seq, ratio: null, sizePx: null, capturedAt, found };
}

export function parseBaselineBroadcast(value: unknown): BaselineBroadcast | null {
  if (!isRecord(value)) {
    return null;
  }
  const { baselinePx, frames } = value;
  if (!isPositiveFinite(baselinePx) || typeof frames !== "number" || !Number.isSafeInteger(frames) || frames < 1) {
    return null;
  }
  return { baselinePx, frames };
}

export function parseUnavailableBroadcast(value: unknown): UnavailableBroadcast | null {
  if (!isRecord(value)) {
    return null;
  }
  const reason = value.reason;
  if (typeof reason !== "string" || !(UNAVAILABLE_REASONS as readonly string[]).includes(reason)) {
    return null;
  }
  const diag = parseUnavailableDiag(value.diag);
  return diag === null ? { reason: reason as UnavailableReason } : { reason: reason as UnavailableReason, diag };
}

/**
 * The six required counts, or null when absent or any of them is malformed.
 * The three optional counts are kept only when well formed; unknown keys are dropped.
 */
export function parseUnavailableDiag(value: unknown): UnavailableDiag | null {
  if (!isRecord(value)) {
    return null;
  }
  const diag: Partial<UnavailableDiag> = {};
  for (const key of UNAVAILABLE_DIAG_KEYS) {
    const count = value[key];
    if (!isCount(count)) {
      return null;
    }
    diag[key] = count;
  }
  for (const key of UNAVAILABLE_DIAG_OPTIONAL_KEYS) {
    const count = value[key];
    if (isCount(count)) {
      diag[key] = count;
    }
  }
  return diag as UnavailableDiag;
}

/** The main screen's memory of the distance stream: the highest sequence number taken. */
export type DistanceStream = { lastSeq: number | null };

export function initialDistanceStream(): DistanceStream {
  return { lastSeq: null };
}

/**
 * Takes one raw distance payload. A malformed payload, or one whose seq is
 * not above every seq taken so far (late, repeated), is ignored.
 */
export function receiveDistance(
  stream: DistanceStream,
  raw: unknown,
): { stream: DistanceStream; reading: DistanceBroadcast | null } {
  const reading = parseDistanceBroadcast(raw);
  if (reading === null) {
    return { stream, reading: null };
  }
  if (stream.lastSeq !== null && reading.seq <= stream.lastSeq) {
    return { stream, reading: null };
  }
  return { stream: { lastSeq: reading.seq }, reading };
}

export type MarkerVisibilityBroadcast = { visible: boolean; seq: number };

export function markerVisibilityBroadcast(input: { visible: boolean; seq: number }): MarkerVisibilityBroadcast {
  return { visible: input.visible, seq: input.seq };
}

/** Null for anything that is not exactly a marker_visibility broadcast. */
export function parseMarkerVisibilityBroadcast(value: unknown): MarkerVisibilityBroadcast | null {
  if (!isRecord(value)) {
    return null;
  }
  const { visible, seq } = value;
  if (typeof visible !== "boolean" || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    return null;
  }
  return { visible, seq };
}

/** The phone's memory of the marker_visibility stream: the highest sequence number taken. */
export type MarkerVisibilityStream = { lastSeq: number | null };

export function initialMarkerVisibilityStream(): MarkerVisibilityStream {
  return { lastSeq: null };
}

/**
 * Takes one raw marker_visibility payload. A malformed payload, or one whose
 * seq is not above every seq taken so far (late, repeated), is ignored.
 */
export function receiveMarkerVisibility(
  stream: MarkerVisibilityStream,
  raw: unknown,
): { stream: MarkerVisibilityStream; visibility: MarkerVisibilityBroadcast | null } {
  const visibility = parseMarkerVisibilityBroadcast(raw);
  if (visibility === null) {
    return { stream, visibility: null };
  }
  if (stream.lastSeq !== null && visibility.seq <= stream.lastSeq) {
    return { stream, visibility: null };
  }
  return { stream: { lastSeq: visibility.seq }, visibility };
}

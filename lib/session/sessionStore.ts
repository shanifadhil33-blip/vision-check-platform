import type { Calibration } from "@/lib/calibration";
import {
  busyError,
  classifyThrown,
  noSessionError,
  staleReadError,
  type VcpError,
} from "@/lib/db/errors";
import type { Json } from "@/lib/db/types";
import {
  appendEvent as rpcAppendEvent,
  attachCalibration as rpcAttachCalibration,
  createSession as rpcCreateSession,
  getSession as rpcGetSession,
  pairSession as rpcPairSession,
  recordPresentation as rpcRecordPresentation,
  setSessionState as rpcSetSessionState,
  setTestMode as rpcSetTestMode,
  submitDirectionResponse as rpcSubmitDirectionResponse,
  submitResponse as rpcSubmitResponse,
  upsertTestQuality as rpcUpsertTestQuality,
  type RpcResult,
} from "@/lib/db/rpc";
import {
  isDirectionChoice,
  type AnyResponseChoice,
  type DirectionChoice,
  type Eye,
  type PresentationPayload,
  type ResponseChoice,
  type SessionStatus,
  type SessionView,
  type TestMode,
} from "@/lib/db/payloads";
import { newClientRequestId } from "./clientRequestId";

/**
 * One answer being sent. C defaults to the letter choice, so every letter
 * caller sees the type it always saw; Landolt C entries use DirectionChoice.
 */
export type ResponseEntry<C extends AnyResponseChoice = ResponseChoice> = {
  clientRequestId: string;
  choice: C;
  respondedAtIso: string;
  latencyMs: number | null;
  state: "pending" | "sent" | "failed";
  responseId: string | null;
  duplicate: boolean | null;
  error: VcpError | null;
  attempts: number;
};

export type SessionSnapshot = {
  sessionId: string | null;
  status: SessionStatus | null;
  version: number | null;
  calibrationId: string | null;
  lastError: VcpError | null;
  responses: Readonly<Record<string, ResponseEntry<AnyResponseChoice>>>;
};

const SERVER_SNAPSHOT: SessionSnapshot = {
  sessionId: null,
  status: null,
  version: null,
  calibrationId: null,
  lastError: null,
  responses: {},
};

const listeners = new Set<() => void>();
let cachedSnapshot: SessionSnapshot = SERVER_SNAPSHOT;
let versionedCallInFlight = false;

const RETRY_WAITS_MS = [300, 1000] as const;
const MAX_SUBMIT_ATTEMPTS = 3;

function emit(next: SessionSnapshot): void {
  cachedSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function patch(partial: Partial<SessionSnapshot>): void {
  emit({
    ...cachedSnapshot,
    ...partial,
  });
}

function adoptSessionView(view: SessionView, extras?: Partial<SessionSnapshot>): void {
  emit({
    ...cachedSnapshot,
    sessionId: view.id,
    status: view.status,
    version: view.version,
    lastError: null,
    ...extras,
  });
}

function setLastError(error: VcpError): void {
  patch({ lastError: error });
}

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): SessionSnapshot {
  return cachedSnapshot;
}

export function getServerSnapshot(): SessionSnapshot {
  return SERVER_SNAPSHOT;
}

export async function createSession(args: {
  distanceMmRequested: number;
  clientBuild: string | null;
}): Promise<RpcResult<SessionView>> {
  const created = await rpcCreateSession({
    distanceMmRequested: args.distanceMmRequested,
    clientBuild: args.clientBuild,
  });
  if (!created.ok) {
    setLastError(created.error);
    return created;
  }

  const loaded = await rpcGetSession(created.data);
  if (!loaded.ok) {
    setLastError(loaded.error);
    return loaded;
  }

  adoptSessionView(loaded.data, { calibrationId: null, responses: {} });
  return loaded;
}

export async function loadSession(sessionId: string): Promise<RpcResult<SessionView>> {
  const loaded = await rpcGetSession(sessionId);
  if (!loaded.ok) {
    setLastError(loaded.error);
    return loaded;
  }
  const sameId = cachedSnapshot.sessionId === loaded.data.id;
  if (
    sameId &&
    cachedSnapshot.version !== null &&
    loaded.data.version < cachedSnapshot.version
  ) {
    return { ok: false, error: staleReadError() };
  }
  if (sameId) {
    adoptSessionView(loaded.data);
  } else {
    adoptSessionView(loaded.data, { calibrationId: null, responses: {} });
  }
  return loaded;
}

export async function attachCalibration(
  calibration: Calibration,
): Promise<RpcResult<string>> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  const result = await rpcAttachCalibration({ sessionId, calibration });
  if (!result.ok) {
    setLastError(result.error);
    return result;
  }

  patch({ calibrationId: result.data, lastError: null });
  return result;
}

export async function pair(): Promise<RpcResult<{ status: SessionStatus; version: number }>> {
  if (versionedCallInFlight) {
    const error = busyError();
    setLastError(error);
    return { ok: false, error };
  }

  const sessionId = cachedSnapshot.sessionId;
  const expectedVersion = cachedSnapshot.version;
  if (sessionId === null || expectedVersion === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  versionedCallInFlight = true;
  try {
    const result = await rpcPairSession({ sessionId, expectedVersion });
    if (!result.ok) {
      if (result.error.kind === "version-conflict") {
        const refreshed = await rpcGetSession(sessionId);
        if (refreshed.ok) {
          adoptSessionView(refreshed.data);
        }
      }
      setLastError(result.error);
      return result;
    }

    patch({
      status: result.data.status,
      version: result.data.version,
      lastError: null,
    });
    return result;
  } finally {
    versionedCallInFlight = false;
  }
}

export async function setState(
  status: SessionStatus,
  currentState: Json,
): Promise<RpcResult<{ status: SessionStatus; version: number }>> {
  if (versionedCallInFlight) {
    const error = busyError();
    setLastError(error);
    return { ok: false, error };
  }

  const sessionId = cachedSnapshot.sessionId;
  const expectedVersion = cachedSnapshot.version;
  if (sessionId === null || expectedVersion === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  versionedCallInFlight = true;
  try {
    const result = await rpcSetSessionState({
      sessionId,
      expectedVersion,
      status,
      currentState,
    });
    if (!result.ok) {
      if (result.error.kind === "version-conflict") {
        const refreshed = await rpcGetSession(sessionId);
        if (refreshed.ok) {
          adoptSessionView(refreshed.data);
        }
      }
      setLastError(result.error);
      return result;
    }

    patch({
      status: result.data.status,
      version: result.data.version,
      lastError: null,
    });
    return result;
  } finally {
    versionedCallInFlight = false;
  }
}

export async function recordPresentation(
  payload: PresentationPayload,
): Promise<RpcResult<string>> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  const result = await rpcRecordPresentation({
    sessionId,
    presentation: payload,
  });
  if (!result.ok) {
    setLastError(result.error);
    return result;
  }

  patch({ lastError: null });
  return result;
}

export async function appendEvent(args: {
  type: string;
  payload: Json;
}): Promise<RpcResult<string>> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  const result = await rpcAppendEvent({
    sessionId,
    type: args.type,
    payload: args.payload,
  });
  if (!result.ok) {
    setLastError(result.error);
    return result;
  }

  patch({ lastError: null });
  return result;
}

/**
 * A quality write: the payload itself, or a builder run when this write's
 * turn comes (so it can read data that is fresh at that moment). A builder
 * returning null skips the write.
 */
export type QualityWrite = Json | ((sessionId: string) => Promise<Json | null>);

export type QualityWriteOptions = {
  /**
   * Off by default. When on, a first attempt that fails with kind "network"
   * is sent once more with the same payload, before the next write starts.
   */
  retryOnceOnNetworkFailure?: boolean;
};

/** Returned as data when a builder skipped its write. No RPC was made. */
export const QUALITY_WRITE_SKIPPED = "skipped";

/** Every quality write for this store, in call order. Settles, never rejects. */
let qualityChain: Promise<unknown> = Promise.resolve();

/**
 * Writes the quality row for the session current when this is called, not
 * when it runs. Calls run strictly in order: each starts only after the
 * previous one has settled, success or failure, so writes are always sent in
 * order. A write stopped by its time limit (lib/db/rpc.ts) counts as settled,
 * though the server may still finish it. The letter page writes eye both.
 */
export function upsertTestQuality(
  quality: QualityWrite,
  eye: Eye = "both",
  options: QualityWriteOptions = {},
): Promise<RpcResult<string>> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return Promise.resolve({ ok: false, error });
  }

  const write = qualityChain.then(async (): Promise<RpcResult<string>> => {
    let payload: Json | null;
    try {
      payload = typeof quality === "function" ? await quality(sessionId) : quality;
    } catch (thrown) {
      const error = classifyThrown(thrown);
      setLastError(error);
      return { ok: false, error };
    }
    if (payload === null) {
      return { ok: true, data: QUALITY_WRITE_SKIPPED };
    }
    let result = await rpcUpsertTestQuality({ sessionId, eye, quality: payload });
    if (options.retryOnceOnNetworkFailure === true && !result.ok && result.error.kind === "network") {
      result = await rpcUpsertTestQuality({ sessionId, eye, quality: payload });
    }
    if (!result.ok) {
      setLastError(result.error);
      return result;
    }
    patch({ lastError: null });
    return result;
  });
  // The chain waits for this write to settle, whatever its outcome, before the next starts.
  qualityChain = write.then(
    () => undefined,
    () => undefined,
  );
  return write;
}

/** Landolt C sessions only, straight after create while the status is created. */
export async function setTestMode(testMode: TestMode): Promise<RpcResult<TestMode>> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  const result = await rpcSetTestMode({ sessionId, testMode });
  if (!result.ok) {
    setLastError(result.error);
    return result;
  }

  patch({ lastError: null });
  return result;
}

/**
 * Quality row for the eye tested (the Landolt C page). Goes through
 * upsertTestQuality, so it shares the one ordered chain.
 */
export function upsertTestQualityForEye(
  eye: Eye,
  quality: QualityWrite,
  options: QualityWriteOptions = {},
): Promise<RpcResult<string>> {
  return upsertTestQuality(quality, eye, options);
}

function upsertResponse(presentationId: string, entry: ResponseEntry<AnyResponseChoice>): void {
  patch({
    responses: {
      ...cachedSnapshot.responses,
      [presentationId]: entry,
    },
    lastError: entry.error,
  });
}

/**
 * Single send path for first submit and failed-entry resend.
 * Reuses entry.clientRequestId, choice, respondedAtIso and latencyMs.
 * increments attempts on each try.
 */
async function sendResponseEntry<C extends AnyResponseChoice>(
  sessionId: string,
  presentationId: string,
  entry: ResponseEntry<C>,
): Promise<RpcResult<ResponseEntry<C>>> {
  let lastError: VcpError | null = null;
  let working = entry;

  for (let round = 1; round <= MAX_SUBMIT_ATTEMPTS; round += 1) {
    const pending: ResponseEntry<C> = {
      ...working,
      attempts: working.attempts + 1,
      state: "pending",
      error: null,
    };
    upsertResponse(presentationId, pending);
    working = pending;

    const choice: AnyResponseChoice = working.choice;
    // A C answer goes only to vcp_submit_direction_response; a letter answer only to vcp_submit_response.
    const result = isDirectionChoice(choice)
      ? await rpcSubmitDirectionResponse({
          sessionId,
          presentationId,
          clientRequestId: working.clientRequestId,
          choice,
          respondedAtIso: working.respondedAtIso,
          latencyMs: working.latencyMs,
        })
      : await rpcSubmitResponse({
          sessionId,
          presentationId,
          clientRequestId: working.clientRequestId,
          choice,
          respondedAtIso: working.respondedAtIso,
          latencyMs: working.latencyMs,
        });

    if (result.ok) {
      const sent: ResponseEntry<C> = {
        ...working,
        state: "sent",
        responseId: result.data.id,
        duplicate: result.data.duplicate,
        error: null,
      };
      upsertResponse(presentationId, sent);
      patch({ lastError: null });
      return { ok: true, data: sent };
    }

    lastError = result.error;
    const failed: ResponseEntry<C> = {
      ...working,
      state: "failed",
      error: result.error,
    };
    upsertResponse(presentationId, failed);
    working = failed;

    const canRetry = result.error.retryable && round < MAX_SUBMIT_ATTEMPTS;
    if (!canRetry) {
      setLastError(result.error);
      return { ok: false, error: result.error };
    }

    const waitIndex = round - 1;
    const waitMs = RETRY_WAITS_MS[waitIndex] ?? 1000;
    await sleep(waitMs);
  }

  const fallback = lastError ?? noSessionError();
  setLastError(fallback);
  return { ok: false, error: fallback };
}

export async function submitResponse(
  presentationId: string,
  choice: ResponseChoice,
  latencyMs: number | null,
): Promise<RpcResult<ResponseEntry>> {
  return submitAnyResponse(presentationId, choice, latencyMs, isLetterChoice);
}

/** Landolt C answer: same idempotent send path, through vcp_submit_direction_response. */
export async function submitDirectionResponse(
  presentationId: string,
  choice: DirectionChoice,
  latencyMs: number | null,
): Promise<RpcResult<ResponseEntry<DirectionChoice>>> {
  return submitAnyResponse(presentationId, choice, latencyMs, isDirectionChoice);
}

function isLetterChoice(choice: AnyResponseChoice): choice is ResponseChoice {
  return !isDirectionChoice(choice);
}

async function submitAnyResponse<C extends AnyResponseChoice>(
  presentationId: string,
  choice: C,
  latencyMs: number | null,
  sameKind: (stored: AnyResponseChoice) => stored is C,
): Promise<RpcResult<ResponseEntry<C>>> {
  const stored = cachedSnapshot.responses[presentationId];
  // An entry of the other kind is never resent through this kind's RPC.
  const existing =
    stored !== undefined && sameKind(stored.choice) ? (stored as ResponseEntry<C>) : undefined;
  if (existing !== undefined) {
    if (existing.state === "sent" || existing.state === "pending") {
      return { ok: true, data: existing };
    }

    const sessionId = cachedSnapshot.sessionId;
    if (sessionId === null) {
      const error = noSessionError();
      setLastError(error);
      return { ok: false, error };
    }
    // failed: resend same entry; ignore new choice and latencyMs.
    return sendResponseEntry(sessionId, presentationId, existing);
  }

  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    const error = noSessionError();
    setLastError(error);
    return { ok: false, error };
  }

  const entry: ResponseEntry<C> = {
    clientRequestId: newClientRequestId(),
    choice,
    respondedAtIso: new Date().toISOString(),
    latencyMs,
    state: "pending",
    responseId: null,
    duplicate: null,
    error: null,
    attempts: 0,
  };
  upsertResponse(presentationId, entry);
  return sendResponseEntry(sessionId, presentationId, entry);
}

export function reset(): RpcResult<null> {
  versionedCallInFlight = false;
  emit({
    sessionId: null,
    status: null,
    version: null,
    calibrationId: null,
    lastError: null,
    responses: {},
  });
  return { ok: true, data: null };
}

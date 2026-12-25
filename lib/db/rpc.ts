import type { SupabaseClient } from "@supabase/supabase-js";
import { calibrationForTestRecord, type Calibration } from "@/lib/calibration";
import { getSupabaseBrowserClient } from "./client";
import type { LandoltDatabase } from "./landoltTypes";
import {
  classifyPostgrestFailure,
  classifyThrown,
  unexpectedShape,
  type VcpError,
} from "./errors";
import {
  parseAnsweredLatencies,
  parseAnsweredTrials,
  parseDirectionSubmitResult,
  parseSessionView,
  parseSubmitResult,
  parseTestMode,
  parseVersionedStatus,
  type AnsweredLatency,
  type AnsweredTrial,
  type DirectionChoice,
  type DirectionSubmitResult,
  type Eye,
  type PresentationPayload,
  type ResponseChoice,
  type SessionStatus,
  type SessionView,
  type SubmitResult,
  type TestMode,
  type VersionedStatus,
} from "./payloads";
import type { Json } from "./types";

/**
 * Every call in this file has a time limit, applied once in callRpc, so no
 * stuck request can hold up a test for good. Stopping a call does not undo it:
 * the server may still have saved it, or may save it later.
 */
const RPC_TIMEOUT_MS = 15000;
/** Shorter: this read comes first in a quality write's turn in the session store's chain. */
const ANSWERED_LATENCIES_TIMEOUT_MS = 10000;

type RpcReply = { data: unknown; error: unknown; status: number };

type RpcRequest = PromiseLike<RpcReply> & {
  abortSignal(signal: AbortSignal): PromiseLike<RpcReply>;
};

/**
 * Stops the request once limitMs has passed. The stopped request comes back
 * with status 0, which classifyPostgrestFailure reads as "network"; the
 * library does not send it again, because rpc() is a POST
 * (node_modules/@supabase/postgrest-js/src/PostgrestBuilder.ts, the fetch
 * catch in executeWithRetry and the res.catch after it). The function check is
 * for test clients that answer with a plain promise.
 */
function withTimeLimit(request: RpcRequest, limitMs: number): PromiseLike<RpcReply> {
  return typeof request.abortSignal === "function"
    ? request.abortSignal(AbortSignal.timeout(limitMs))
    : request;
}

export type RpcResult<T> = { ok: true; data: T } | { ok: false; error: VcpError };

async function callRpc<T>(
  run: () => RpcRequest,
  parse: (data: unknown) => T | null,
  emptyMessage: string,
  limitMs: number = RPC_TIMEOUT_MS,
): Promise<RpcResult<T>> {
  try {
    const { data, error, status } = await withTimeLimit(run(), limitMs);
    if (error) {
      return { ok: false, error: classifyPostgrestFailure(error, status) };
    }
    const parsed = parse(data);
    if (parsed === null) {
      return { ok: false, error: unexpectedShape(emptyMessage) };
    }
    return { ok: true, data: parsed };
  } catch (thrown) {
    return { ok: false, error: classifyThrown(thrown) };
  }
}

function parseUuid(data: unknown): string | null {
  return typeof data === "string" && data.length > 0 ? data : null;
}

function parseBoolean(data: unknown): boolean | null {
  return typeof data === "boolean" ? data : null;
}

export async function getSession(sessionId: string): Promise<RpcResult<SessionView>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_get_session", {
        p_session_id: sessionId,
      }),
    parseSessionView,
    "vcp_get_session returned an unexpected shape",
  );
}

export async function getAnsweredTrials(
  sessionId: string,
): Promise<RpcResult<AnsweredTrial[]>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_get_answered_trials", {
        p_session_id: sessionId,
      }),
    parseAnsweredTrials,
    "vcp_get_answered_trials returned an unexpected shape",
  );
}

/**
 * The answer times of a session, from the same vcp_get_answered_trials call,
 * read with a parser that accepts letter and Landolt C rows alike. Used only
 * for the quality row's answer-time summary. Stopped after
 * ANSWERED_LATENCIES_TIMEOUT_MS.
 */
export async function getAnsweredLatencies(sessionId: string): Promise<RpcResult<AnsweredLatency[]>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_get_answered_trials", {
        p_session_id: sessionId,
      }),
    parseAnsweredLatencies,
    "vcp_get_answered_trials returned an unexpected shape",
    ANSWERED_LATENCIES_TIMEOUT_MS,
  );
}

export async function createSession(args: {
  distanceMmRequested: number;
  clientBuild: string | null;
}): Promise<RpcResult<string>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_create_session", {
        p_distance_mm_requested: args.distanceMmRequested,
        p_client_build: args.clientBuild,
      }),
    parseUuid,
    "vcp_create_session returned an unexpected shape",
  );
}

export async function pairSession(args: {
  sessionId: string;
  expectedVersion: number;
}): Promise<RpcResult<VersionedStatus>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_pair_session", {
        p_session_id: args.sessionId,
        p_expected_version: args.expectedVersion,
      }),
    parseVersionedStatus,
    "vcp_pair_session returned an unexpected shape",
  );
}

export async function setSessionState(args: {
  sessionId: string;
  expectedVersion: number;
  status: SessionStatus;
  currentState: Json;
}): Promise<RpcResult<VersionedStatus>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_set_session_state", {
        p_session_id: args.sessionId,
        p_expected_version: args.expectedVersion,
        p_status: args.status,
        p_current_state: args.currentState,
      }),
    parseVersionedStatus,
    "vcp_set_session_state returned an unexpected shape",
  );
}

export async function attachCalibration(args: {
  sessionId: string;
  calibration: Calibration;
}): Promise<RpcResult<string>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_attach_calibration", {
        p_session_id: args.sessionId,
        p_calibration: calibrationForTestRecord(
          args.calibration,
          new Date().toISOString(),
        ),
      }),
    parseUuid,
    "vcp_attach_calibration returned an unexpected shape",
  );
}

export async function recordPresentation(args: {
  sessionId: string;
  presentation: PresentationPayload;
}): Promise<RpcResult<string>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_record_presentation", {
        p_session_id: args.sessionId,
        p_presentation: args.presentation,
      }),
    parseUuid,
    "vcp_record_presentation returned an unexpected shape",
  );
}

export async function recordRendered(args: {
  sessionId: string;
  presentationId: string;
  actualLetterHeightDevicePx: number;
  actualStrokeWidthDevicePx: number | null;
  renderedAtIso: string;
}): Promise<RpcResult<boolean>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_record_rendered", {
        p_session_id: args.sessionId,
        p_presentation_id: args.presentationId,
        p_actual_letter_height_device_px: args.actualLetterHeightDevicePx,
        p_actual_stroke_width_device_px: args.actualStrokeWidthDevicePx,
        p_rendered_at: args.renderedAtIso,
      }),
    parseBoolean,
    "vcp_record_rendered returned an unexpected shape",
  );
}

export async function submitResponse(args: {
  sessionId: string;
  presentationId: string;
  clientRequestId: string;
  choice: ResponseChoice;
  respondedAtIso: string;
  latencyMs: number | null;
}): Promise<RpcResult<SubmitResult>> {
  const responseKind = args.choice.kind === "letter" ? "letter" : "not_sure";
  const responseLetter = args.choice.kind === "letter" ? args.choice.letter : null;
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_submit_response", {
        p_session_id: args.sessionId,
        p_presentation_id: args.presentationId,
        p_client_request_id: args.clientRequestId,
        p_response_kind: responseKind,
        p_response_letter: responseLetter,
        p_responded_at: args.respondedAtIso,
        p_latency_ms: args.latencyMs,
      }),
    parseSubmitResult,
    "vcp_submit_response returned an unexpected shape",
  );
}

export async function appendEvent(args: {
  sessionId: string;
  type: string;
  payload: Json;
}): Promise<RpcResult<string>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_append_event", {
        p_session_id: args.sessionId,
        p_type: args.type,
        p_payload: args.payload,
      }),
    parseUuid,
    "vcp_append_event returned an unexpected shape",
  );
}

export async function upsertTestQuality(args: {
  sessionId: string;
  eye: Eye;
  quality: Json;
}): Promise<RpcResult<string>> {
  return callRpc(
    () =>
      getSupabaseBrowserClient().rpc("vcp_upsert_test_quality", {
        p_session_id: args.sessionId,
        p_eye: args.eye,
        p_quality: args.quality,
      }),
    parseUuid,
    "vcp_upsert_test_quality returned an unexpected shape",
  );
}

/**
 * The same browser client typed with the two Landolt C functions. Nothing new
 * is created: it is the anon-key client from ./client under a wider type.
 */
function landoltClient(): SupabaseClient<LandoltDatabase> {
  return getSupabaseBrowserClient() as unknown as SupabaseClient<LandoltDatabase>;
}

/** Allowed only while the session status is created. Called by the C page straight after create. */
export async function setTestMode(args: {
  sessionId: string;
  testMode: TestMode;
}): Promise<RpcResult<TestMode>> {
  return callRpc(
    () =>
      landoltClient().rpc("vcp_set_test_mode", {
        p_session_id: args.sessionId,
        p_test_mode: args.testMode,
      }),
    parseTestMode,
    "vcp_set_test_mode returned an unexpected shape",
  );
}

export function directionResponseArgs(choice: DirectionChoice): {
  responseKind: "direction" | "not_sure";
  responseDirection: string | null;
} {
  if (choice.kind === "direction") {
    return { responseKind: "direction", responseDirection: choice.direction };
  }
  return { responseKind: "not_sure", responseDirection: null };
}

export async function submitDirectionResponse(args: {
  sessionId: string;
  presentationId: string;
  clientRequestId: string;
  choice: DirectionChoice;
  respondedAtIso: string;
  latencyMs: number | null;
}): Promise<RpcResult<DirectionSubmitResult>> {
  const { responseKind, responseDirection } = directionResponseArgs(args.choice);
  return callRpc(
    () =>
      landoltClient().rpc("vcp_submit_direction_response", {
        p_session_id: args.sessionId,
        p_presentation_id: args.presentationId,
        p_client_request_id: args.clientRequestId,
        p_response_kind: responseKind,
        p_response_direction: responseDirection,
        p_responded_at: args.respondedAtIso,
        p_latency_ms: args.latencyMs,
      }),
    parseDirectionSubmitResult,
    "vcp_submit_direction_response returned an unexpected shape",
  );
}

import type { SloanLetter } from "@/lib/acuity/sloan";
import { SLOAN_LETTERS } from "@/lib/acuity/sloan";
import { COARSEST_TESTED_STEP_INDEX, FINEST_TESTED_STEP_INDEX } from "@/lib/acuity/testLevels";
import {
  C_FINEST_STEP_INDEX,
  LANDOLT_DIRECTIONS,
  QUICK_FINEST_STEP_INDEX,
  type CFloorStepIndex,
  type CResult,
  type LandoltDirection,
} from "@/lib/acuity/landoltStaircase";
import type { LandoltCrowding, LandoltEye, LandoltJourney } from "@/lib/acuity/landoltWording";
import type { Json } from "@/lib/db/types";

export type RunContext = {
  correction: "none" | "contacts" | "glasses";
  stepIndices: number[];
  finestLimitedBy: "screen-resolution" | "viewport-size" | "requested-bound";
  coarsestLimitedBy: "screen-resolution" | "viewport-size" | "requested-bound";
  voidedTrialIndices: number[];
};

export type RunResult =
  | { kind: "measured" | "screen-limited" | "test-floor"; stepIndex: number }
  | { kind: "not-measurable"; coarsestStepIndex: number };

export type LoopState =
  | { phase: "ready"; run: RunContext | null; positionConfirmed?: boolean }
  | {
      phase: "awaiting_response";
      trialIndex: number;
      presentationId: string;
      choices: SloanLetter[];
      run: RunContext | null;
    }
  | {
      phase: "responded";
      trialIndex: number;
      presentationId: string;
      responseId: string;
      responseKind: "letter" | "not_sure";
      responseLetter: SloanLetter | null;
      run: RunContext | null;
    }
  | {
      phase: "complete";
      trialsCompleted: number;
      run: RunContext | null;
      result: RunResult | null;
      nextSessionId: string | null;
    };

/**
 * A Landolt C run: the letter run fields plus the test mode, the eye and the
 * C type. Letter runs never carry these keys, so letter JSON is unchanged.
 *
 * crowding is optional because C states saved before the C type existed have
 * no such key: those runs were all isolated, and landoltCrowdingOf reads a
 * missing key as "isolated". The C page always writes it on a new run.
 *
 * journey is "quick" for the customer quick check only. A staff run never
 * carries the key, so staff JSON is unchanged.
 */
export type LandoltRunContext = RunContext & {
  testMode: "landolt";
  eye: LandoltEye;
  crowding?: LandoltCrowding;
  journey?: LandoltJourney;
};

/** The C type of a run; a run saved before the C type existed is isolated. */
export function landoltCrowdingOf(run: LandoltRunContext): LandoltCrowding {
  return run.crowding ?? "isolated";
}

/**
 * The finest step a run may offer, and the only step that ends it as
 * test-floor: 6/5 for the quick check, 6/3 for staff. The one place this is
 * decided. null (no run yet) gives the staff floor.
 */
export function landoltFloorOf(run: Pick<LandoltRunContext, "journey"> | null): CFloorStepIndex {
  return run?.journey === "quick" ? QUICK_FINEST_STEP_INDEX : C_FINEST_STEP_INDEX;
}

/**
 * Landolt C loop states. Kept out of LoopState so the letter page, which
 * types against LoopState, sees exactly the letter states it saw before.
 * The ready state is shared with letters and is told apart by run.testMode.
 */
export type LandoltLoopState =
  | { phase: "ready"; run: LandoltRunContext; positionConfirmed?: boolean }
  | {
      phase: "awaiting_response";
      testMode: "landolt";
      trialIndex: number;
      presentationId: string;
      practice: boolean;
      run: LandoltRunContext;
    }
  | {
      phase: "responded";
      testMode: "landolt";
      trialIndex: number;
      presentationId: string;
      responseId: string;
      responseKind: "direction" | "not_sure";
      responseDirection: LandoltDirection | null;
      run: LandoltRunContext;
    }
  | {
      phase: "complete";
      testMode: "landolt";
      trialsCompleted: number;
      run: LandoltRunContext;
      result: CResult | null;
      nextSessionId: string | null;
    };

export type AnyLoopState = LoopState | LandoltLoopState;

const SLOAN_SET: ReadonlySet<string> = new Set(SLOAN_LETTERS);

const DIRECTION_SET: ReadonlySet<string> = new Set(LANDOLT_DIRECTIONS);

const EYES: ReadonlySet<string> = new Set(["right", "left", "both"]);

const CROWDINGS: ReadonlySet<string> = new Set(["isolated", "crowded"]);

const SESSION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CORRECTIONS: ReadonlySet<string> = new Set(["none", "contacts", "glasses"]);

const LIMITS: ReadonlySet<string> = new Set([
  "screen-resolution",
  "viewport-size",
  "requested-bound",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSloanLetter(value: unknown): value is SloanLetter {
  return typeof value === "string" && SLOAN_SET.has(value);
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isLimit(
  value: unknown,
): value is RunContext["finestLimitedBy"] {
  return typeof value === "string" && LIMITS.has(value);
}

/**
 * finestStepIndex defaults to the letter floor, so every letter caller gets
 * exactly the check it had before. Only the Landolt C parser passes its own.
 */
function parseStepIndices(
  value: unknown,
  finestStepIndex: number = FINEST_TESTED_STEP_INDEX,
): number[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const stepIndices: number[] = [];
  for (const entry of value) {
    if (
      typeof entry !== "number" ||
      !Number.isInteger(entry) ||
      entry < finestStepIndex ||
      entry > COARSEST_TESTED_STEP_INDEX
    ) {
      return null;
    }
    const previous = stepIndices[stepIndices.length - 1];
    if (previous !== undefined && entry !== previous + 1) {
      return null;
    }
    stepIndices.push(entry);
  }
  return stepIndices;
}

function parseVoidedTrialIndices(value: unknown): number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const voidedTrialIndices: number[] = [];
  for (const entry of value) {
    if (!isNonNegInt(entry)) {
      return null;
    }
    voidedTrialIndices.push(entry);
  }
  return voidedTrialIndices;
}

export function parseRunContext(
  value: unknown,
  finestStepIndex: number = FINEST_TESTED_STEP_INDEX,
): RunContext | null {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.correction !== "string" || !CORRECTIONS.has(value.correction)) {
    return null;
  }
  const stepIndices = parseStepIndices(value.stepIndices, finestStepIndex);
  if (stepIndices === null) {
    return null;
  }
  if (!isLimit(value.finestLimitedBy) || !isLimit(value.coarsestLimitedBy)) {
    return null;
  }
  const voidedTrialIndices = parseVoidedTrialIndices(value.voidedTrialIndices);
  if (voidedTrialIndices === null) {
    return null;
  }
  return {
    correction: value.correction as RunContext["correction"],
    stepIndices,
    finestLimitedBy: value.finestLimitedBy,
    coarsestLimitedBy: value.coarsestLimitedBy,
    voidedTrialIndices,
  };
}

export function parseRunResult(value: unknown): RunResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const kind = value.kind;
  if (kind === "measured" || kind === "screen-limited" || kind === "test-floor") {
    if (
      typeof value.stepIndex !== "number" ||
      !Number.isInteger(value.stepIndex) ||
      value.stepIndex < FINEST_TESTED_STEP_INDEX ||
      value.stepIndex > COARSEST_TESTED_STEP_INDEX
    ) {
      return null;
    }
    return { kind, stepIndex: value.stepIndex };
  }
  if (kind === "not-measurable") {
    if (
      typeof value.coarsestStepIndex !== "number" ||
      !Number.isInteger(value.coarsestStepIndex) ||
      value.coarsestStepIndex < FINEST_TESTED_STEP_INDEX ||
      value.coarsestStepIndex > COARSEST_TESTED_STEP_INDEX
    ) {
      return null;
    }
    return { kind, coarsestStepIndex: value.coarsestStepIndex };
  }
  return null;
}

function nextSessionIdFrom(value: unknown): string | null {
  if (typeof value === "string" && SESSION_UUID_RE.test(value)) {
    return value;
  }
  return null;
}

function parseChoices(value: unknown): SloanLetter[] | null {
  if (!Array.isArray(value) || value.length !== 5) {
    return null;
  }
  const choices: SloanLetter[] = [];
  for (const entry of value) {
    if (!isSloanLetter(entry)) {
      return null;
    }
    choices.push(entry);
  }
  return choices;
}

/** True when the raw state belongs to a Landolt C run (top-level or run testMode). */
function isLandoltFamily(value: Record<string, unknown>): boolean {
  if (value.testMode === "landolt") {
    return true;
  }
  const run = value.run;
  return isRecord(run) && run.testMode === "landolt";
}

/** Letter states only, exactly as before. A Landolt C state is refused (null). */
export function parseLoopState(value: unknown): LoopState | null {
  if (!isRecord(value)) {
    return null;
  }
  if (isLandoltFamily(value)) {
    return null;
  }
  return parseLetterLoopState(value);
}

/** Either family: letter states by the letter rules, C states by the C rules. */
export function parseAnyLoopState(value: unknown): AnyLoopState | null {
  if (!isRecord(value)) {
    return null;
  }
  if (isLandoltFamily(value)) {
    return parseLandoltLoopState(value);
  }
  return parseLetterLoopState(value);
}

export function isLandoltRun(run: RunContext | null | undefined): run is LandoltRunContext {
  return (
    run !== null &&
    run !== undefined &&
    "testMode" in run &&
    (run as { testMode?: unknown }).testMode === "landolt"
  );
}

export function isLandoltState(state: AnyLoopState): state is LandoltLoopState {
  return isLandoltRun(state.run);
}

export function parseLandoltRunContext(value: unknown): LandoltRunContext | null {
  if (!isRecord(value) || value.testMode !== "landolt") {
    return null;
  }
  const eye = value.eye;
  if (typeof eye !== "string" || !EYES.has(eye)) {
    return null;
  }
  const crowding = value.crowding;
  if (crowding !== undefined && (typeof crowding !== "string" || !CROWDINGS.has(crowding))) {
    return null;
  }
  const journey = value.journey;
  if (journey !== undefined && journey !== "quick") {
    return null;
  }
  const journeyKey: Pick<LandoltRunContext, "journey"> = journey === undefined ? {} : { journey };
  const base = parseRunContext(value, landoltFloorOf(journeyKey));
  if (base === null) {
    return null;
  }
  const parsed: LandoltRunContext = { ...base, testMode: "landolt", eye: eye as LandoltEye };
  // A missing key (a state saved before the C type existed) stays missing, so
  // that state writes back byte for byte; landoltCrowdingOf reads it as isolated.
  if (crowding !== undefined) {
    parsed.crowding = crowding as LandoltCrowding;
  }
  return { ...parsed, ...journeyKey };
}

/** C step bounds: the run's floor to 10. Letter results never come through here. */
function isStepIndex(value: unknown, floorStepIndex: CFloorStepIndex): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= floorStepIndex &&
    value <= COARSEST_TESTED_STEP_INDEX
  );
}

export function parseCResult(
  value: unknown,
  floorStepIndex: CFloorStepIndex = C_FINEST_STEP_INDEX,
): CResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const kind = value.kind;
  if (kind === "measured" || kind === "screen-limited") {
    return isStepIndex(value.stepIndex, floorStepIndex) ? { kind, stepIndex: value.stepIndex } : null;
  }
  if (kind === "test-floor") {
    return value.stepIndex === floorStepIndex ? { kind, stepIndex: floorStepIndex } : null;
  }
  if (kind === "not-measurable") {
    return isStepIndex(value.coarsestStepIndex, floorStepIndex)
      ? { kind, coarsestStepIndex: value.coarsestStepIndex }
      : null;
  }
  if (kind === "inconsistent") {
    return { kind };
  }
  return null;
}

function isDirection(value: unknown): value is LandoltDirection {
  return typeof value === "string" && DIRECTION_SET.has(value);
}

function parseLandoltLoopState(value: Record<string, unknown>): LandoltLoopState | null {
  const run = parseLandoltRunContext(value.run);
  if (run === null) {
    return null;
  }
  const phase = value.phase;
  if (phase === "ready") {
    const positionConfirmed = value.positionConfirmed;
    if (positionConfirmed === undefined) {
      return { phase: "ready", run };
    }
    if (typeof positionConfirmed !== "boolean") {
      return null;
    }
    return { phase: "ready", run, positionConfirmed };
  }
  if (value.testMode !== "landolt") {
    return null;
  }
  if (phase === "complete") {
    if (!isNonNegInt(value.trialsCompleted)) {
      return null;
    }
    return {
      phase: "complete",
      testMode: "landolt",
      trialsCompleted: value.trialsCompleted,
      run,
      result: parseCResult(value.result, landoltFloorOf(run)),
      nextSessionId: nextSessionIdFrom(value.nextSessionId),
    };
  }
  if (!isNonNegInt(value.trialIndex)) {
    return null;
  }
  if (typeof value.presentationId !== "string" || value.presentationId.length === 0) {
    return null;
  }
  if (phase === "awaiting_response") {
    // A C state offers no letter choices; one that carries them is refused.
    if ("choices" in value) {
      return null;
    }
    if (typeof value.practice !== "boolean") {
      return null;
    }
    return {
      phase: "awaiting_response",
      testMode: "landolt",
      trialIndex: value.trialIndex,
      presentationId: value.presentationId,
      practice: value.practice,
      run,
    };
  }
  if (phase === "responded") {
    if (typeof value.responseId !== "string" || value.responseId.length === 0) {
      return null;
    }
    // A C answer is never a letter.
    if ("responseLetter" in value) {
      return null;
    }
    const responseKind = value.responseKind;
    const rawDirection = value.responseDirection;
    let responseDirection: LandoltDirection | null;
    if (responseKind === "direction") {
      if (!isDirection(rawDirection)) {
        return null;
      }
      responseDirection = rawDirection;
    } else if (responseKind === "not_sure") {
      if (rawDirection !== null) {
        return null;
      }
      responseDirection = null;
    } else {
      return null;
    }
    return {
      phase: "responded",
      testMode: "landolt",
      trialIndex: value.trialIndex,
      presentationId: value.presentationId,
      responseId: value.responseId,
      responseKind,
      responseDirection,
      run,
    };
  }
  return null;
}

function parseLetterLoopState(value: Record<string, unknown>): LoopState | null {
  const run = parseRunContext(value.run);
  const phase = value.phase;
  if (phase === "ready") {
    const positionConfirmed = value.positionConfirmed;
    if (positionConfirmed === undefined) {
      return { phase: "ready", run };
    }
    if (typeof positionConfirmed !== "boolean") {
      return null;
    }
    return { phase: "ready", run, positionConfirmed };
  }
  if (phase === "complete") {
    if (!isNonNegInt(value.trialsCompleted)) {
      return null;
    }
    return {
      phase: "complete",
      trialsCompleted: value.trialsCompleted,
      run,
      result: parseRunResult(value.result),
      nextSessionId: nextSessionIdFrom(value.nextSessionId),
    };
  }
  if (phase === "awaiting_response") {
    if (!isNonNegInt(value.trialIndex)) {
      return null;
    }
    if (typeof value.presentationId !== "string" || value.presentationId.length === 0) {
      return null;
    }
    const choices = parseChoices(value.choices);
    if (choices === null) {
      return null;
    }
    return {
      phase: "awaiting_response",
      trialIndex: value.trialIndex,
      presentationId: value.presentationId,
      choices,
      run,
    };
  }
  if (phase === "responded") {
    if (!isNonNegInt(value.trialIndex)) {
      return null;
    }
    if (typeof value.presentationId !== "string" || value.presentationId.length === 0) {
      return null;
    }
    if (typeof value.responseId !== "string" || value.responseId.length === 0) {
      return null;
    }
    const responseKind = value.responseKind;
    if (responseKind !== "letter" && responseKind !== "not_sure") {
      return null;
    }
    const responseLetter = value.responseLetter;
    if (responseKind === "letter") {
      if (!isSloanLetter(responseLetter)) {
        return null;
      }
      return {
        phase: "responded",
        trialIndex: value.trialIndex,
        presentationId: value.presentationId,
        responseId: value.responseId,
        responseKind: "letter",
        responseLetter,
        run,
      };
    }
    if (responseLetter !== null) {
      return null;
    }
    return {
      phase: "responded",
      trialIndex: value.trialIndex,
      presentationId: value.presentationId,
      responseId: value.responseId,
      responseKind: "not_sure",
      responseLetter: null,
      run,
    };
  }
  return null;
}

function runJson(run: RunContext): Json {
  const body: { [key: string]: Json } = {
    correction: run.correction,
    stepIndices: [...run.stepIndices],
    finestLimitedBy: run.finestLimitedBy,
    coarsestLimitedBy: run.coarsestLimitedBy,
    voidedTrialIndices: [...run.voidedTrialIndices],
  };
  // Only a Landolt C run carries these keys, so a letter run's JSON is unchanged.
  if (isLandoltRun(run)) {
    body.testMode = run.testMode;
    body.eye = run.eye;
    if (run.crowding !== undefined) {
      body.crowding = run.crowding;
    }
    if (run.journey !== undefined) {
      body.journey = run.journey;
    }
  }
  return body;
}

function resultJson(result: RunResult): Json {
  if (result.kind === "not-measurable") {
    return {
      kind: result.kind,
      coarsestStepIndex: result.coarsestStepIndex,
    };
  }
  return {
    kind: result.kind,
    stepIndex: result.stepIndex,
  };
}

function withRun(body: { [key: string]: Json }, run: RunContext | null | undefined): Json {
  if (run !== null && run !== undefined) {
    body.run = runJson(run);
  }
  return body;
}

/** positionConfirmed is written only when true, so every other ready write clears it. */
export function readyState(
  run?: RunContext | null,
  options?: { positionConfirmed?: boolean },
): Json {
  const body: { [key: string]: Json } = { phase: "ready" };
  if (options?.positionConfirmed === true) {
    body.positionConfirmed = true;
  }
  return withRun(body, run);
}

export function awaitingResponseState(args: {
  trialIndex: number;
  presentationId: string;
  choices: SloanLetter[];
  run?: RunContext | null;
}): Json {
  return withRun(
    {
      phase: "awaiting_response",
      trialIndex: args.trialIndex,
      presentationId: args.presentationId,
      choices: [...args.choices],
    },
    args.run,
  );
}

export function respondedState(args: {
  trialIndex: number;
  presentationId: string;
  responseId: string;
  responseKind: "letter" | "not_sure";
  responseLetter: SloanLetter | null;
  run?: RunContext | null;
}): Json {
  return withRun(
    {
      phase: "responded",
      trialIndex: args.trialIndex,
      presentationId: args.presentationId,
      responseId: args.responseId,
      responseKind: args.responseKind,
      responseLetter: args.responseLetter,
    },
    args.run,
  );
}

export function completeState(
  trialsCompleted: number,
  options?: {
    run?: RunContext | null;
    result?: RunResult | null;
    nextSessionId?: string | null;
  },
): Json {
  const body: { [key: string]: Json } = {
    phase: "complete",
    trialsCompleted,
  };
  const withOptionalRun = withRun(body, options?.run);
  const result = options?.result;
  if (result !== null && result !== undefined) {
    body.result = resultJson(result);
  }
  const nextSessionId = options?.nextSessionId;
  if (typeof nextSessionId === "string") {
    body.nextSessionId = nextSessionId;
  }
  return withOptionalRun;
}

export function landoltAwaitingResponseState(args: {
  trialIndex: number;
  presentationId: string;
  practice: boolean;
  run: LandoltRunContext;
}): Json {
  return withRun(
    {
      phase: "awaiting_response",
      testMode: "landolt",
      trialIndex: args.trialIndex,
      presentationId: args.presentationId,
      practice: args.practice,
    },
    args.run,
  );
}

export function landoltRespondedState(args: {
  trialIndex: number;
  presentationId: string;
  responseId: string;
  responseKind: "direction" | "not_sure";
  responseDirection: LandoltDirection | null;
  run: LandoltRunContext;
}): Json {
  return withRun(
    {
      phase: "responded",
      testMode: "landolt",
      trialIndex: args.trialIndex,
      presentationId: args.presentationId,
      responseId: args.responseId,
      responseKind: args.responseKind,
      responseDirection: args.responseKind === "direction" ? args.responseDirection : null,
    },
    args.run,
  );
}

function cResultJson(result: CResult): Json {
  if (result.kind === "not-measurable") {
    return { kind: result.kind, coarsestStepIndex: result.coarsestStepIndex };
  }
  if (result.kind === "inconsistent") {
    return { kind: result.kind };
  }
  return { kind: result.kind, stepIndex: result.stepIndex };
}

export function landoltCompleteState(
  trialsCompleted: number,
  options: {
    run: LandoltRunContext;
    result: CResult;
    nextSessionId?: string | null;
  },
): Json {
  const body: { [key: string]: Json } = {
    phase: "complete",
    testMode: "landolt",
    trialsCompleted,
  };
  withRun(body, options.run);
  body.result = cResultJson(options.result);
  if (typeof options.nextSessionId === "string") {
    body.nextSessionId = options.nextSessionId;
  }
  return body;
}

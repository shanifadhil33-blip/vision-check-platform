import {
  PHONE_STILL_WAITING_MS,
  phoneCanBeStillWaiting,
  phonePositionWasReset,
  phoneScreenBeforeFirstLetter,
  phoneShowsReconnecting,
} from "@/lib/acuity/autoStart";
import { PHONE_SESSION_ENDED } from "@/lib/acuity/flowWording";
import type { LandoltJourney } from "@/lib/acuity/landoltWording";
import type { SloanLetter } from "@/lib/acuity/sloan";
import type { VcpError, VcpErrorKind } from "@/lib/db/errors";
import { isDirectionChoice, type AnyResponseChoice } from "@/lib/db/payloads";
import { movementSwitchOn } from "@/lib/movement/switch";
import { joinSessionChannel, type SessionChannel } from "@/lib/session/channel";
import {
  parseAnyLoopState,
  readyState,
  type AnyLoopState,
} from "@/lib/session/loopState";
import * as sessionStore from "@/lib/session/sessionStore";
import {
  choosingPatch,
  phoneEyeLine,
  phoneJourney,
  phoneSentLabel,
  respondedStateFor,
  testModeOf,
  type PhoneTestMode,
} from "./remoteView";
import type { PhoneMovement, PhoneMovementView } from "./movement/phoneMovement";

type PhoneErrorContext = "answer" | "connect";

function phoneErrorMessage(kind: VcpErrorKind, context: PhoneErrorContext): string {
  if (kind === "network" || kind === "submission-in-flight") {
    return context === "answer"
      ? "Couldn’t send your answer. Check your connection and tap to try again."
      : "Couldn’t connect to the main screen. Check your connection, then reload this page.";
  }
  if (kind === "session-not-found") {
    return PHONE_SESSION_ENDED;
  }
  return context === "answer"
    ? "Something went wrong sending your answer. Tap to try again."
    : "Something went wrong connecting to the main screen. Reload this page to try again.";
}

export type RemoteUiPhase =
  | "loading"
  | "not_found"
  | "connect"
  | "go_to_mark"
  | "at_mark"
  | "waiting"
  | "choosing"
  | "sent"
  | "send_failed"
  | "complete"
  | "error";

export type RemoteSnapshot = {
  phase: RemoteUiPhase;
  sessionId: string | null;
  choices: readonly SloanLetter[];
  presentationId: string | null;
  trialIndex: number | null;
  errorMessage: string | null;
  choiceLocked: boolean;
  /** True once the phone has shown at least one choice set. */
  everSawTrial: boolean;
  /** Label for the last confirmed answer ("N" or "Not sure"); never right/wrong. */
  lastSentLabel: string | null;
  /** Immediate tap highlight while sending. */
  selectedChoice: AnyResponseChoice | null;
  /** "I’m at my mark" write in flight. */
  positionSending: boolean;
  /** Last "I’m at my mark" write failed. */
  positionFailed: boolean;
  /** Sent back to go_to_mark after a tap; cleared by the next successful tap. */
  positionReset: boolean;
  /** No phase change for PHONE_STILL_WAITING_MS in at_mark, waiting or sent. */
  stillWaiting: boolean;
  /** Three or more refreshes in a row have failed. */
  reconnecting: boolean;
  /** The loaded session's requested test distance; null until loaded. */
  distanceMmRequested: number | null;
  /** Letters unless the loop state's run says Landolt C. */
  testMode: PhoneTestMode;
  /** The C on screen is a practice C (Landolt C only). */
  practice: boolean;
  /** The C run is crowded (Landolt C only): the phone adds the ignore-the-bars line. */
  crowded: boolean;
  /** "quick": the customer quick check, whose C screens show the client's instructions. */
  journey: LandoltJourney | null;
  /** Which eye to cover, from the C run; null for letters. */
  eyeLine: string | null;
  /** Movement detection only; null whenever the switch is off. */
  movement: PhoneMovementView | null;
};

const POLL_MS = 3000;

const SERVER_SNAPSHOT: RemoteSnapshot = {
  phase: "loading",
  sessionId: null,
  choices: [],
  presentationId: null,
  trialIndex: null,
  errorMessage: null,
  choiceLocked: false,
  everSawTrial: false,
  lastSentLabel: null,
  selectedChoice: null,
  positionSending: false,
  positionFailed: false,
  positionReset: false,
  stillWaiting: false,
  reconnecting: false,
  distanceMmRequested: null,
  testMode: "letters",
  practice: false,
  crowded: false,
  journey: null,
  eyeLine: null,
  movement: null,
};

const listeners = new Set<() => void>();
let cachedSnapshot: RemoteSnapshot = SERVER_SNAPSHOT;

let channel: SessionChannel | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let catchUpRegistered = false;
let pollInFlight = false;
let connectInFlight = false;
let positionInFlight = false;
let answerInFlight = false;
/** The presentation the in-flight answer is for; null when no answer is in flight. */
let answeringPresentationId: string | null = null;
/** The presentation whose responded state this phone last wrote; it is never answered again. */
let lastAnsweredPresentationId: string | null = null;
let disposed = false;
let choicesShownAtMs: number | null = null;
let lastHandledPresentationId: string | null = null;
let followedNextSession = false;
let stillWaitingTimer: ReturnType<typeof setTimeout> | null = null;
let consecutiveFailedRefreshes = 0;
/** Movement detection: null unless this phone's address has movement=1. */
let phoneMovement: PhoneMovement | null = null;

function emit(next: RemoteSnapshot): void {
  cachedSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function clearStillWaitingTimer(): void {
  if (stillWaitingTimer !== null) {
    clearTimeout(stillWaitingTimer);
    stillWaitingTimer = null;
  }
}

function armStillWaiting(phase: RemoteUiPhase): void {
  clearStillWaitingTimer();
  if (!phoneCanBeStillWaiting(phase)) {
    return;
  }
  stillWaitingTimer = setTimeout(() => {
    stillWaitingTimer = null;
    if (!disposed && cachedSnapshot.phase === phase) {
      emit({ ...cachedSnapshot, stillWaiting: true });
    }
  }, PHONE_STILL_WAITING_MS);
}

function patch(partial: Partial<RemoteSnapshot>): void {
  const next: RemoteSnapshot = {
    ...cachedSnapshot,
    ...partial,
  };
  const phaseChanged = next.phase !== cachedSnapshot.phase;
  if (phaseChanged) {
    next.stillWaiting = false;
    armStillWaiting(next.phase);
  }
  emit(next);
  if (phaseChanged && phoneMovement !== null) {
    phoneMovement.phaseChanged(next.phase);
  }
}

function noteRefreshFailed(error: unknown): void {
  consecutiveFailedRefreshes += 1;
  if (consecutiveFailedRefreshes === 1) {
    console.error(error);
  }
  if (phoneShowsReconnecting(consecutiveFailedRefreshes) && !cachedSnapshot.reconnecting) {
    patch({ reconnecting: true });
  }
}

function noteRefreshSucceeded(): void {
  consecutiveFailedRefreshes = 0;
  if (cachedSnapshot.reconnecting) {
    patch({ reconnecting: false });
  }
}

function failWithError(error: VcpError, context: PhoneErrorContext): void {
  console.error(error);
  patch({ phase: "error", errorMessage: phoneErrorMessage(error.kind, context) });
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): RemoteSnapshot {
  return cachedSnapshot;
}

export function getServerSnapshot(): RemoteSnapshot {
  return SERVER_SNAPSHOT;
}

function refreshWhenVisible(): void {
  if (document.visibilityState === "visible") {
    void refreshFromServer();
  }
}

function refreshOnReturn(): void {
  void refreshFromServer();
}

function registerCatchUp(): void {
  if (catchUpRegistered) {
    return;
  }
  catchUpRegistered = true;
  document.addEventListener("visibilitychange", refreshWhenVisible);
  window.addEventListener("online", refreshOnReturn);
  window.addEventListener("pageshow", refreshOnReturn);
}

function removeCatchUp(): void {
  if (!catchUpRegistered) {
    return;
  }
  document.removeEventListener("visibilitychange", refreshWhenVisible);
  window.removeEventListener("online", refreshOnReturn);
  window.removeEventListener("pageshow", refreshOnReturn);
  catchUpRegistered = false;
}

function stopPoll(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollInFlight = false;
  removeCatchUp();
}

function leaveChannel(): void {
  if (channel !== null) {
    channel.leave();
    channel = null;
  }
}

function showSessionEnded(): void {
  stopPoll();
  leaveChannel();
  patch({
    phase: "not_found",
    choices: [],
    presentationId: null,
    trialIndex: null,
    choiceLocked: false,
    errorMessage: PHONE_SESSION_ENDED,
    selectedChoice: null,
    positionFailed: false,
  });
}

function followNextSession(nextSessionId: string): void {
  if (followedNextSession) {
    return;
  }
  followedNextSession = true;
  window.location.replace(
    movementSwitchOn(window.location.search)
      ? `/remote?session=${nextSessionId}&movement=1`
      : `/remote?session=${nextSessionId}`,
  );
}

/** Patches only on a change, so a letter state (always null) never adds a patch. */
function patchEyeLine(state: AnyLoopState): void {
  const eyeLine = phoneEyeLine(state);
  if (eyeLine !== cachedSnapshot.eyeLine) {
    patch({ eyeLine });
  }
}

/** Patches only on a change, so a letter or staff C state (always null) never adds a patch. */
function patchJourney(state: AnyLoopState): void {
  const journey = phoneJourney(state);
  if (journey !== cachedSnapshot.journey) {
    patch({ journey });
  }
}

function applyLoopState(state: AnyLoopState | null, status: string | null): void {
  if (status === "abandoned") {
    showSessionEnded();
    return;
  }

  if (state !== null) {
    const testMode = testModeOf(state);
    if (testMode !== cachedSnapshot.testMode) {
      patch({ testMode });
    }
    patchEyeLine(state);
    patchJourney(state);
  }

  if (status === "complete" || (state !== null && state.phase === "complete")) {
    if (state !== null && state.phase === "complete" && state.nextSessionId !== null) {
      followNextSession(state.nextSessionId);
    }
    patch({
      phase: "complete",
      choices: [],
      presentationId: null,
      trialIndex: null,
      choiceLocked: false,
      errorMessage: null,
      positionFailed: false,
    });
    return;
  }

  if (status === "paired" && state !== null && state.phase === "ready") {
    const current = cachedSnapshot.phase;
    if (current === "not_found" || current === "error" || current === "complete") {
      return;
    }
    const next =
      phoneScreenBeforeFirstLetter("paired", state.positionConfirmed === true) ?? "go_to_mark";
    if (current === next) {
      return;
    }
    patch({
      phase: next,
      choices: [],
      presentationId: null,
      trialIndex: null,
      choiceLocked: false,
      errorMessage: null,
      selectedChoice: null,
      positionFailed: false,
      positionReset: phonePositionWasReset(current, next) ? true : cachedSnapshot.positionReset,
    });
    return;
  }

  if (state !== null && state.phase === "awaiting_response") {
    if (
      cachedSnapshot.phase === "send_failed" &&
      state.presentationId === cachedSnapshot.presentationId
    ) {
      return;
    }
    const isNew = state.presentationId !== lastHandledPresentationId;
    if (isNew || cachedSnapshot.phase !== "choosing") {
      if (isNew) {
        choicesShownAtMs = Date.now();
        lastHandledPresentationId = state.presentationId;
      }
      // An earlier answer is still sending: a tap now would be dropped, so these choices
      // show disabled until that answer hands back (unlockNewerChoices).
      const lockForEarlierAnswer =
        answerInFlight && state.presentationId !== answeringPresentationId;
      patch(
        lockForEarlierAnswer
          ? { ...choosingPatch(state), choiceLocked: true }
          : choosingPatch(state),
      );
    }
    return;
  }

  if (state !== null && state.phase === "responded") {
    if (cachedSnapshot.phase === "choosing" || cachedSnapshot.phase === "sent") {
      // Choices are kept so the answered set stays on screen, greyed out, until the next one.
      patch({
        phase: "waiting",
        presentationId: null,
        trialIndex: null,
        choiceLocked: false,
        positionFailed: false,
      });
    }
    return;
  }

  if (
    cachedSnapshot.phase === "connect" ||
    cachedSnapshot.phase === "loading" ||
    cachedSnapshot.phase === "go_to_mark" ||
    cachedSnapshot.phase === "at_mark" ||
    cachedSnapshot.phase === "waiting" ||
    cachedSnapshot.phase === "sent"
  ) {
    if (status === "paired" || status === "running") {
      const beforeFirstLetter = cachedSnapshot.everSawTrial
        ? null
        : phoneScreenBeforeFirstLetter(
            status,
            state !== null && state.phase === "ready" && state.positionConfirmed === true,
          );
      const next = beforeFirstLetter ?? "waiting";
      patch({
        phase: next,
        choices: [],
        presentationId: null,
        trialIndex: null,
        choiceLocked: false,
        errorMessage: null,
        positionFailed: false,
        positionReset: phonePositionWasReset(cachedSnapshot.phase, next)
          ? true
          : cachedSnapshot.positionReset,
      });
    }
  }
}

async function refreshFromServer(): Promise<void> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null || disposed) {
    return;
  }
  const loaded = await sessionStore.loadSession(sessionId);
  if (!loaded.ok) {
    if (loaded.error.kind === "session-not-found") {
      console.error(loaded.error);
      showSessionEnded();
      return;
    }
    if (loaded.error.kind !== "stale-read" && !disposed) {
      noteRefreshFailed(loaded.error);
    }
    return;
  }
  if (disposed) {
    return;
  }
  noteRefreshSucceeded();
  if (loaded.data.distanceMmRequested !== cachedSnapshot.distanceMmRequested) {
    patch({ distanceMmRequested: loaded.data.distanceMmRequested });
  }
  applyLoopState(parseAnyLoopState(loaded.data.currentState), loaded.data.status);
}

async function pollOnce(): Promise<void> {
  if (pollInFlight || disposed) {
    return;
  }
  pollInFlight = true;
  try {
    await refreshFromServer();
  } finally {
    pollInFlight = false;
  }
}

/** Channel + poll. Called from RemoteClient useEffect. */
export function watchRemote(sessionId: string): void {
  if (disposed) {
    return;
  }
  if (channel === null) {
    const onNudge = (): void => {
      void refreshFromServer();
    };
    channel =
      phoneMovement !== null ? phoneMovement.joinChannel(sessionId, onNudge) : joinSessionChannel(sessionId, onNudge);
  }
  if (pollTimer === null) {
    pollTimer = setInterval(() => {
      void pollOnce();
    }, POLL_MS);
  }
  registerCatchUp();
}

export async function bootstrap(sessionId: string): Promise<void> {
  disposed = false;
  patch({
    phase: "loading",
    sessionId,
    choices: [],
    presentationId: null,
    trialIndex: null,
    errorMessage: null,
    choiceLocked: false,
  });
  if (movementSwitchOn(window.location.search)) {
    await startPhoneMovement(sessionId);
    if (disposed) {
      return;
    }
  }

  sessionStore.reset();
  const loaded = await sessionStore.loadSession(sessionId);
  if (!loaded.ok) {
    if (loaded.error.kind === "session-not-found") {
      console.error(loaded.error);
      showSessionEnded();
      return;
    }
    failWithError(loaded.error, "connect");
    return;
  }

  patch({ distanceMmRequested: loaded.data.distanceMmRequested });

  if (loaded.data.status === "abandoned") {
    showSessionEnded();
    return;
  }

  // Known before pairing, so the screens after the tap already use the right wording.
  const loadedState = parseAnyLoopState(loaded.data.currentState);
  if (loadedState !== null && testModeOf(loadedState) !== cachedSnapshot.testMode) {
    patch({ testMode: testModeOf(loadedState) });
  }
  if (loadedState !== null) {
    patchEyeLine(loadedState);
    patchJourney(loadedState);
  }

  if (loaded.data.status === "created") {
    patch({ phase: "connect", errorMessage: null });
    await connect();
    return;
  }

  const loopState = loadedState;
  if (loaded.data.status === "running" && loopState !== null && loopState.phase === "responded") {
    patch({ everSawTrial: true });
  }
  applyLoopState(loopState, loaded.data.status);
  if (cachedSnapshot.phase === "loading") {
    patch({ phase: "waiting", errorMessage: null });
  }
}

export async function connect(): Promise<void> {
  if (connectInFlight) {
    return;
  }
  if (cachedSnapshot.phase !== "connect") {
    return;
  }
  const session = sessionStore.getSnapshot();
  if (session.status !== "created") {
    return;
  }

  connectInFlight = true;
  try {
    const result = await sessionStore.pair();
    if (!result.ok) {
      failWithError(result.error, "connect");
      return;
    }
    patch({
      phase: phoneScreenBeforeFirstLetter(result.data.status, false) ?? "waiting",
      errorMessage: null,
    });
    if (channel !== null) {
      await channel.sendNudge("paired");
    }
  } finally {
    connectInFlight = false;
  }
}

type PositionAttempt = "ok" | "conflict" | { failed: unknown };

async function writePositionOnce(sessionId: string): Promise<PositionAttempt> {
  const reloaded = await sessionStore.loadSession(sessionId);
  if (!reloaded.ok) {
    if (reloaded.error.kind === "stale-read") {
      return "conflict";
    }
    return { failed: reloaded.error };
  }
  const state = parseAnyLoopState(reloaded.data.currentState);
  if (reloaded.data.status !== "paired" || state === null || state.phase !== "ready") {
    return { failed: { status: reloaded.data.status, state } };
  }
  if (state.positionConfirmed === true) {
    return "ok";
  }
  const written = await sessionStore.setState(
    "paired",
    readyState(state.run, { positionConfirmed: true }),
  );
  if (written.ok) {
    return "ok";
  }
  if (written.error.kind === "version-conflict") {
    return "conflict";
  }
  return { failed: written.error };
}

/** The customer's tap at their mark. The main screen starts only after this write. */
export async function confirmPosition(): Promise<void> {
  if (positionInFlight || disposed) {
    return;
  }
  if (cachedSnapshot.phase !== "go_to_mark") {
    return;
  }
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    return;
  }
  // Movement detection only: in the tap itself, so the camera prompt comes from it.
  phoneMovement?.tapAtMark();

  positionInFlight = true;
  patch({ positionSending: true, positionFailed: false });
  try {
    let outcome = await writePositionOnce(sessionId);
    if (outcome === "conflict") {
      outcome = await writePositionOnce(sessionId);
    }
    if (disposed) {
      return;
    }
    if (outcome !== "ok") {
      console.error(outcome === "conflict" ? "version-conflict after retry" : outcome.failed);
      if (cachedSnapshot.phase === "go_to_mark") {
        patch({ positionFailed: true });
      }
      return;
    }
    if (channel !== null) {
      await channel.sendNudge("paired");
    }
    patch({ positionReset: false });
    if (cachedSnapshot.phase === "go_to_mark") {
      patch({ phase: "at_mark", positionFailed: false });
    }
  } finally {
    positionInFlight = false;
    if (!disposed) {
      patch({ positionSending: false });
    }
  }
}

type WriteRespondedResult =
  | { ok: true }
  | { ok: false; kind: VcpErrorKind; original: unknown };

async function writeRespondedOnce(
  presentationId: string,
  trialIndex: number,
  responseId: string,
  choice: AnyResponseChoice,
): Promise<WriteRespondedResult> {
  const sessionId = cachedSnapshot.sessionId;
  if (sessionId === null) {
    return { ok: false, kind: "no-session", original: "No session id" };
  }

  const attempt = async (): Promise<
    "ok" | "conflict" | { failKind: VcpErrorKind; original: unknown }
  > => {
    const reloaded = await sessionStore.loadSession(sessionId);
    if (!reloaded.ok) {
      if (reloaded.error.kind === "stale-read") {
        return "conflict";
      }
      return { failKind: reloaded.error.kind, original: reloaded.error };
    }
    if (
      reloaded.data.status === "complete" ||
      reloaded.data.status === "abandoned"
    ) {
      return { failKind: "session-not-found", original: reloaded.data };
    }
    const state = parseAnyLoopState(reloaded.data.currentState);
    if (
      state === null ||
      state.phase !== "awaiting_response" ||
      state.presentationId !== presentationId
    ) {
      return {
        failKind: "unknown",
        original: { status: reloaded.data.status, state },
      };
    }
    const responded = respondedStateFor(state, { trialIndex, presentationId, responseId }, choice);
    if (responded === null) {
      return {
        failKind: "unknown",
        original: { status: reloaded.data.status, state, choice },
      };
    }
    const written = await sessionStore.setState("running", responded);
    if (written.ok) {
      return "ok";
    }
    if (written.error.kind === "version-conflict") {
      return "conflict";
    }
    return { failKind: written.error.kind, original: written.error };
  };

  const first = await attempt();
  if (first === "ok") {
    return { ok: true };
  }
  if (first === "conflict") {
    const second = await attempt();
    if (second === "ok") {
      return { ok: true };
    }
    if (second === "conflict") {
      return {
        ok: false,
        kind: "version-conflict",
        original: "version-conflict after retry",
      };
    }
    return { ok: false, kind: second.failKind, original: second.original };
  }
  return { ok: false, kind: first.failKind, original: first.original };
}

/**
 * Called right after an answer() call hands answerInFlight back. Choices for
 * another presentation that arrived while it was sending were shown locked;
 * free them, unless a tap on them is itself sending (selectedChoice set).
 */
function unlockNewerChoices(answeredPresentationId: string): void {
  if (
    !disposed &&
    cachedSnapshot.phase === "choosing" &&
    cachedSnapshot.presentationId !== answeredPresentationId &&
    cachedSnapshot.choiceLocked &&
    cachedSnapshot.selectedChoice === null
  ) {
    patch({ choiceLocked: false });
  }
}

/**
 * A failed answer shows its error only while its own presentation is on
 * screen. Once newer choices are up, the error is logged and the screen is
 * left alone, so it never covers live choices with a Retry for another C.
 */
function showSendFailed(presentationId: string, kind: VcpErrorKind, original: unknown): void {
  if (cachedSnapshot.presentationId !== presentationId) {
    console.error("Answer failed after newer choices arrived; the screen is left as it is.", original);
    return;
  }
  patch({
    phase: "send_failed",
    choiceLocked: false,
    errorMessage: phoneErrorMessage(kind, "answer"),
  });
}

export async function answer(choice: AnyResponseChoice): Promise<void> {
  if (answerInFlight) {
    return;
  }
  if (cachedSnapshot.phase !== "choosing" && cachedSnapshot.phase !== "send_failed") {
    return;
  }
  // A C screen sends only C answers, a letter screen only letter answers.
  if (isDirectionChoice(choice) !== (cachedSnapshot.testMode === "landolt")) {
    return;
  }
  const presentationId = cachedSnapshot.presentationId;
  const trialIndex = cachedSnapshot.trialIndex;
  if (presentationId === null || trialIndex === null) {
    return;
  }
  // Its responded state is already written; a second write would answer it twice.
  if (presentationId === lastAnsweredPresentationId) {
    return;
  }

  const existing = sessionStore.getSnapshot().responses[presentationId];
  if (existing !== undefined && existing.state === "pending") {
    return;
  }

  answerInFlight = true;
  answeringPresentationId = presentationId;
  // Set once this call hands answerInFlight back, so the finally block never clears a later answer's flag.
  let released = false;
  patch({ choiceLocked: true, selectedChoice: choice });

  try {
    let sentEntry = existing !== undefined && existing.state === "sent" ? existing : null;

    if (sentEntry === null) {
      let latencyMs: number | null = null;
      if (choicesShownAtMs !== null) {
        latencyMs = Math.round(Date.now() - choicesShownAtMs);
      }

      const submitted = isDirectionChoice(choice)
        ? await sessionStore.submitDirectionResponse(presentationId, choice, latencyMs)
        : await sessionStore.submitResponse(presentationId, choice, latencyMs);
      if (!submitted.ok) {
        console.error(submitted.error);
        if (submitted.error.kind === "session-not-found") {
          showSessionEnded();
          return;
        }
        showSendFailed(presentationId, submitted.error.kind, submitted.error);
        return;
      }

      if (submitted.data.state !== "sent" || submitted.data.responseId === null) {
        console.error("Response not confirmed.", submitted.data);
        showSendFailed(presentationId, "unknown", submitted.data);
        return;
      }
      sentEntry = submitted.data;
    }

    if (sentEntry.responseId === null) {
      console.error("Response not confirmed.", sentEntry);
      showSendFailed(presentationId, "unknown", sentEntry);
      return;
    }

    const wrote = await writeRespondedOnce(
      presentationId,
      trialIndex,
      sentEntry.responseId,
      sentEntry.choice,
    );
    if (!wrote.ok) {
      console.error(wrote.original);
      if (wrote.kind === "session-not-found") {
        showSessionEnded();
        return;
      }
      showSendFailed(presentationId, wrote.kind, wrote.original);
      return;
    }

    lastAnsweredPresentationId = presentationId;
    // Only while this presentation is still on screen: newer choices that arrived meanwhile stay live.
    if (cachedSnapshot.presentationId === presentationId) {
      patch({
        phase: "sent",
        choiceLocked: true,
        errorMessage: null,
        lastSentLabel: phoneSentLabel(sentEntry.choice),
        selectedChoice: null,
      });
    }
    // Released before the nudge, so a tap on choices that arrive during it is sent, not dropped.
    answerInFlight = false;
    answeringPresentationId = null;
    released = true;
    unlockNewerChoices(presentationId);
    if (channel !== null) {
      await channel.sendNudge("responded");
    }
  } catch (error) {
    // A throw before the answer was confirmed must not leave "Sending your answer…" locked on screen.
    // After release the answer is written, so a failed nudge changes nothing here.
    if (!released) {
      showSendFailed(presentationId, "unknown", error);
    } else {
      console.error(error);
    }
  } finally {
    if (!released) {
      answerInFlight = false;
      answeringPresentationId = null;
      unlockNewerChoices(presentationId);
    }
  }
}

export async function retryFailed(): Promise<void> {
  if (cachedSnapshot.phase !== "send_failed") {
    return;
  }
  const presentationId = cachedSnapshot.presentationId;
  if (presentationId === null) {
    return;
  }
  const entry = sessionStore.getSnapshot().responses[presentationId];
  if (entry === undefined) {
    return;
  }
  await answer(entry.choice);
}

/**
 * Movement detection only. Loads the camera code (never loaded with the
 * switch off) and creates the phone's movement state for this session.
 */
async function startPhoneMovement(sessionId: string): Promise<void> {
  if (phoneMovement !== null) {
    return;
  }
  try {
    const loaded = await import("./movement/phoneMovement");
    if (disposed || phoneMovement !== null) {
      return;
    }
    const created = loaded.createPhoneMovement({
      sessionId,
      onView: (view) => {
        if (phoneMovement === created && !disposed) {
          patch({ movement: view });
        }
      },
    });
    phoneMovement = created;
    patch({ movement: created.view() });
  } catch (error) {
    // The test carries on without movement detection; the main screen stops waiting on its own.
    console.error(error);
  }
}

/** Movement detection only: the "Turn the camera back on" tap. */
export function restartMovementCamera(): void {
  phoneMovement?.restartFromButton();
}

export function disposeRemote(): void {
  disposed = true;
  if (phoneMovement !== null) {
    phoneMovement.dispose();
    phoneMovement = null;
  }
  stopPoll();
  leaveChannel();
  clearStillWaitingTimer();
  consecutiveFailedRefreshes = 0;
  connectInFlight = false;
  positionInFlight = false;
  answerInFlight = false;
  answeringPresentationId = null;
  lastAnsweredPresentationId = null;
  choicesShownAtMs = null;
  lastHandledPresentationId = null;
  followedNextSession = false;
  sessionStore.reset();
  emit({ ...SERVER_SNAPSHOT });
}

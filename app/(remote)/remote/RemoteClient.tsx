"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { FADE_CLASS, useFade } from "@/app/(display)/_shared/useFade";
import {
  PHONE_AT_MARK_BUTTON,
  PHONE_CONNECTED,
  PHONE_CONNECTING,
  phoneGoToMark,
  PHONE_POSITION_FAILED,
} from "@/lib/acuity/autoStart";
import {
  DIRECTION_BUTTON_LABELS,
  PHONE_C_IGNORE_BARS,
  PHONE_NOT_SURE,
  PRACTICE_LABEL,
  QUICK_DO_NOT_GUESS,
  QUICK_GAP_INSTRUCTION,
  QUICK_GAP_QUESTION,
} from "@/lib/acuity/landoltWording";
import type { LandoltDirection } from "@/lib/acuity/landoltStaircase";
import {
  PHONE_LINK_INCOMPLETE,
  PHONE_POSITION_RESET,
  PHONE_RECONNECTING,
  PHONE_SENDING,
  PHONE_SESSION_ENDED,
  PHONE_STILL_WAITING,
  PHONE_TRY_AGAIN,
} from "@/lib/acuity/flowWording";
import type { SloanLetter } from "@/lib/acuity/sloan";
import type { AnyResponseChoice } from "@/lib/db/payloads";
import {
  PHONE_CAMERA_NOTICE,
  PHONE_CAMERA_RESTART_BUTTON,
  PHONE_CAMERA_UNAVAILABLE,
  PHONE_HOLD_INSTRUCTION,
  PHONE_STATUS_GO_BACK,
  PHONE_STATUS_LOST,
} from "@/lib/movement/wording";
import { useSessionStore } from "@/lib/session/useSessionStore";
import CameraView from "./movement/CameraView";
import type { PhoneMovementView } from "./movement/phoneMovement";
import { phoneLookAtScreen, phonePrompt, phoneWaitingLine } from "./remoteView";
import {
  answer,
  bootstrap,
  confirmPosition,
  disposeRemote,
  getServerSnapshot,
  getSnapshot,
  restartMovementCamera,
  retryFailed,
  subscribe,
  watchRemote,
  type RemoteSnapshot,
} from "./remoteController";

type Props = {
  sessionId: string | null;
};

/**
 * Movement on and a window under 720 CSS px tall: the answer buttons use a
 * compact height so the whole answer screen, camera row included, fits a
 * 360 x 640 screen. Tap targets stay at least 44 px. With movement off these
 * classes are never added.
 */
const COMPACT_WHEN_SHORT = "[@media(max-height:719.98px)]";
export const COMPACT_CHOICE_CLASS = `${COMPACT_WHEN_SHORT}:min-h-12`;
export const COMPACT_DIRECTION_CLASS = `${COMPACT_WHEN_SHORT}:min-h-16`;

export function choiceButtonClass(
  selected: boolean,
  dimOthers: boolean,
  variant: "letter" | "not_sure",
  compact = false,
): string {
  const base = compact
    ? `min-h-16 ${COMPACT_CHOICE_CLASS} rounded-lg text-3xl font-semibold transition-colors disabled:cursor-not-allowed`
    : "min-h-16 rounded-lg text-3xl font-semibold transition-colors disabled:cursor-not-allowed";
  if (variant === "not_sure") {
    if (selected) {
      return `${base} border-2 border-sky-400 bg-neutral-800 text-xl font-medium text-neutral-100`;
    }
    if (dimOthers) {
      return `${base} border border-neutral-600 bg-neutral-900 text-xl font-medium text-neutral-100 opacity-40`;
    }
    return `${base} border border-neutral-600 bg-neutral-900 text-xl font-medium text-neutral-100 hover:bg-neutral-800 active:bg-neutral-700`;
  }
  if (selected) {
    return `${base} bg-sky-200 text-neutral-900`;
  }
  if (dimOthers) {
    return `${base} bg-neutral-100 text-neutral-900 opacity-40`;
  }
  return `${base} bg-neutral-100 text-neutral-900 hover:bg-neutral-200 active:bg-neutral-300`;
}

/** Same colours and busy, selected and dimmed states as the letter buttons; at least 88 by 88 CSS px. */
export function directionButtonClass(selected: boolean, dimOthers: boolean, compact = false): string {
  const base = compact
    ? `flex min-h-[88px] ${COMPACT_DIRECTION_CLASS} min-w-[88px] items-center justify-center rounded-lg px-1 text-xl font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed`
    : "flex min-h-[88px] min-w-[88px] items-center justify-center rounded-lg px-1 text-xl font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed";
  if (selected) {
    return `${base} bg-sky-200 text-neutral-900`;
  }
  if (dimOthers) {
    return `${base} bg-neutral-100 text-neutral-900 opacity-40`;
  }
  return `${base} bg-neutral-100 text-neutral-900 hover:bg-neutral-200 active:bg-neutral-300`;
}

/** Fixed cross: Up top centre, Left and Right in the middle row, Down bottom centre. */
const DIRECTION_CELLS: readonly { direction: LandoltDirection; cell: string }[] = [
  { direction: "up", cell: "col-start-2 row-start-1" },
  { direction: "left", cell: "col-start-1 row-start-2" },
  { direction: "right", cell: "col-start-3 row-start-2" },
  { direction: "down", cell: "col-start-2 row-start-3" },
];

/** Phases after the tap in which the phone's own camera status is shown. */
const MOVEMENT_STATUS_PHASES: ReadonlySet<string> = new Set(["at_mark", "waiting", "choosing", "sent", "send_failed"]);

/** The movement block's top padding: pt-2, 8 CSS px. */
export const MOVEMENT_BLOCK_CLASS = "px-4 pt-2";

/**
 * One row of fixed height 96 CSS px (h-24): the camera view on the left,
 * a 12 px gap (gap-3), then the status box. Reserved from the tap onwards.
 */
export const MOVEMENT_ROW_CLASS = "flex h-24 items-center gap-3";

/**
 * The status box fills the rest of the row and the row's whole height, with
 * its text vertically centred. At 360 CSS px wide it is 328 - 54 - 12 = 262 px
 * wide, so the longest line ("The camera isn’t available…") takes three lines
 * of text-lg (3 x 28 = 84 px), inside the 96 px row with no font change.
 */
export const STATUS_BOX_CLASS = "flex h-full min-w-0 flex-1 items-center";

function identity(line: string): string {
  return line;
}

function statusLine(status: PhoneMovementView["status"]): string | null {
  if (status === "lost") {
    return PHONE_STATUS_LOST;
  }
  if (status === "go-back") {
    return PHONE_STATUS_GO_BACK;
  }
  if (status === "unavailable") {
    return PHONE_CAMERA_UNAVAILABLE;
  }
  return null;
}

/** The status line or the restart button, always in the same reserved box. */
export function MovementStatusBox({ status }: { status: PhoneMovementView["status"] }) {
  const line = statusLine(status);
  const { shown, visible } = useFade(line, identity);
  if (status === "needs-restart") {
    return (
      <div className={STATUS_BOX_CLASS}>
        <button
          type="button"
          onClick={() => {
            restartMovementCamera();
          }}
          className="min-h-14 w-full rounded-lg bg-amber-600 px-4 text-lg font-medium text-white hover:bg-amber-500 active:bg-amber-400"
        >
          {PHONE_CAMERA_RESTART_BUTTON}
        </button>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className={`${STATUS_BOX_CLASS} text-left text-lg font-medium`}>
      <span
        aria-hidden={line === null}
        className={`${FADE_CLASS} ${visible && line !== null ? "opacity-100" : "opacity-0"} ${
          shown === PHONE_CAMERA_UNAVAILABLE ? "text-neutral-300" : "text-amber-300"
        }`}
      >
        {shown ?? ""}
      </span>
    </div>
  );
}

/**
 * Movement detection only: the phone's camera view beside its status, from
 * the tap until the test ends. Renders nothing with the switch off.
 */
export function MovementStatus({ snap }: { snap: RemoteSnapshot }) {
  if (snap.movement === null || !MOVEMENT_STATUS_PHASES.has(snap.phase)) {
    return null;
  }
  return (
    <div className={MOVEMENT_BLOCK_CLASS}>
      <div className={MOVEMENT_ROW_CLASS}>
        <CameraView feed={snap.movement.feed} />
        <MovementStatusBox status={snap.movement.status} />
      </div>
    </div>
  );
}

function StillWaitingLine({ show }: { show: boolean }) {
  return (
    <p className="min-h-6 text-neutral-400" aria-live="polite">
      {show ? PHONE_STILL_WAITING : ""}
    </p>
  );
}

export default function RemoteClient({ sessionId }: Props) {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    return () => {
      disposeRemote();
    };
  }, []);

  useEffect(() => {
    if (sessionId === null) {
      return;
    }
    void bootstrap(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (snap.sessionId !== null && snap.phase !== "not_found" && snap.phase !== "loading") {
      watchRemote(snap.sessionId);
    }
  }, [snap.sessionId, snap.phase]);

  return (
    <>
      <p role="status" className="min-h-5 px-4 pt-3 text-center text-sm text-neutral-400">
        {snap.reconnecting ? PHONE_RECONNECTING : ""}
      </p>
      <MovementStatus snap={snap} />
      <RemoteScreen sessionId={sessionId} snap={snap} />
    </>
  );
}

export function RemoteScreen({ sessionId, snap }: { sessionId: string | null; snap: RemoteSnapshot }) {
  const session = useSessionStore();

  if (sessionId === null) {
    return (
      <main className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-neutral-400">{PHONE_LINK_INCOMPLETE}</p>
      </main>
    );
  }

  if (snap.phase === "loading" || snap.phase === "connect") {
    return (
      <main className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-neutral-300" aria-live="polite">
          {PHONE_CONNECTING}
        </p>
      </main>
    );
  }

  if (snap.phase === "not_found") {
    return (
      <main className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-neutral-400">{PHONE_SESSION_ENDED}</p>
      </main>
    );
  }

  if (snap.phase === "error") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <p className="text-red-400">
          {snap.errorMessage ??
            "Something went wrong connecting to the main screen. Reload this page to try again."}
        </p>
        <button
          type="button"
          onClick={() => {
            void bootstrap(sessionId);
          }}
          className="min-h-14 w-full max-w-sm rounded-lg bg-sky-700 px-6 text-lg font-medium text-white hover:bg-sky-800 active:bg-sky-900"
        >
          {PHONE_TRY_AGAIN}
        </button>
      </main>
    );
  }

  if (snap.phase === "go_to_mark") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <p className="text-lg text-emerald-400">{PHONE_CONNECTED}</p>
        {snap.positionReset && (
          <p className="text-lg leading-relaxed text-neutral-100">{PHONE_POSITION_RESET}</p>
        )}
        <p className="text-lg leading-relaxed text-neutral-200">
          {phoneGoToMark(snap.distanceMmRequested)}
        </p>
        {snap.movement !== null && (
          <p className="text-lg leading-relaxed text-neutral-200">{PHONE_HOLD_INSTRUCTION}</p>
        )}
        <div className="flex w-full max-w-sm flex-col gap-2">
          <button
            type="button"
            disabled={snap.positionSending}
            aria-busy={snap.positionSending}
            onClick={() => {
              void confirmPosition();
            }}
            className={`min-h-14 w-full rounded-lg ${snap.journey === "quick" ? "bg-sky-700" : "bg-sky-600"} px-6 text-lg font-medium text-white ${snap.journey === "quick" ? "hover:bg-sky-800 active:bg-sky-900" : "hover:bg-sky-500 active:bg-sky-400"} disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {snap.positionSending ? PHONE_SENDING : PHONE_AT_MARK_BUTTON}
          </button>
          {snap.movement !== null && (
            <p className="text-base leading-relaxed text-neutral-300">{PHONE_CAMERA_NOTICE}</p>
          )}
          <p className="min-h-12 text-red-400" aria-live="polite">
            {snap.positionFailed ? PHONE_POSITION_FAILED : ""}
          </p>
        </div>
      </main>
    );
  }

  if (snap.phase === "at_mark") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        <p className="text-lg text-emerald-400">{PHONE_CONNECTED}</p>
        <p className="text-lg leading-relaxed text-neutral-200">
          {phoneLookAtScreen(snap.testMode)}
        </p>
        {snap.testMode === "landolt" && snap.eyeLine !== null && (
          <p className="text-lg font-bold leading-relaxed text-neutral-100">{snap.eyeLine}</p>
        )}
        <StillWaitingLine show={snap.stillWaiting} />
      </main>
    );
  }

  if (snap.phase === "complete") {
    return (
      <main className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-lg text-emerald-400">{"Test complete. Your result is on the main screen. Keep this page open if you’d like to test again."}</p>
      </main>
    );
  }

  if (snap.phase === "waiting" || snap.phase === "sent") {
    const waitingLine = phoneWaitingLine(snap.testMode, snap.everSawTrial);
    if (snap.testMode === "landolt" || snap.choices.length > 0) {
      // The answer buttons stay where they were, greyed out and inert, with the status below them.
      const status = (
        <WaitingStatus
          lastSentLabel={snap.lastSentLabel}
          waitingLine={waitingLine}
          stillWaiting={snap.stillWaiting}
        />
      );
      return snap.testMode === "landolt" ? (
        <LandoltAnswerScreen snap={snap} interaction={null} status={status} />
      ) : (
        <LetterAnswerScreen snap={snap} interaction={null} status={status} />
      );
    }
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        {snap.lastSentLabel !== null && (
          <p className="text-neutral-200">{`Answer sent: ${snap.lastSentLabel}`}</p>
        )}
        <p className="text-neutral-300">{waitingLine}</p>
        <StillWaitingLine show={snap.stillWaiting} />
      </main>
    );
  }

  if (snap.phase === "send_failed") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-red-400">
          {snap.errorMessage ??
            "Something went wrong sending your answer. Tap to try again."}
        </p>
        <button
          type="button"
          disabled={snap.choiceLocked}
          onClick={() => {
            void retryFailed();
          }}
          className={`min-h-14 w-full max-w-sm rounded-lg ${snap.journey === "quick" ? "bg-amber-700" : "bg-amber-600"} px-6 text-lg font-medium text-white ${snap.journey === "quick" ? "hover:bg-amber-800 active:bg-amber-900" : "hover:bg-amber-500 active:bg-amber-400"}`}
        >
          {snap.choiceLocked ? PHONE_SENDING : "Tap to retry"}
        </button>
      </main>
    );
  }

  const presentationId = snap.presentationId;
  const entry =
    presentationId === null ? undefined : session.responses[presentationId];
  const disabled =
    snap.choiceLocked ||
    entry?.state === "pending" ||
    entry?.state === "sent";
  const interaction: AnswerInteraction = { disabled, onAnswer: sendAnswer };

  if (snap.testMode === "landolt") {
    return <LandoltAnswerScreen snap={snap} interaction={interaction} status={null} />;
  }
  return <LetterAnswerScreen snap={snap} interaction={interaction} status={null} />;
}

function sendAnswer(choice: AnyResponseChoice): void {
  void answer(choice);
}

/**
 * The live answer screen passes its disabled state and the tap handler.
 * null is the waiting screen: every button disabled and dimmed, no selected
 * state, and no click handler at all, so nothing there can reach answer().
 */
type AnswerInteraction = {
  disabled: boolean;
  onAnswer: (choice: AnyResponseChoice) => void;
};

/** Status lines under the greyed buttons, in the waiting screen's wording and order. */
function WaitingStatus({
  lastSentLabel,
  waitingLine,
  stillWaiting,
}: {
  lastSentLabel: string | null;
  waitingLine: string;
  stillWaiting: boolean;
}) {
  return (
    <div role="status" className="flex flex-col items-center gap-2 text-center">
      {lastSentLabel !== null && <p className="text-neutral-200">{`Answer sent: ${lastSentLabel}`}</p>}
      <p className="text-neutral-300">{waitingLine}</p>
      <StillWaitingLine show={stillWaiting} />
    </div>
  );
}

function answerScreenLook(snap: RemoteSnapshot, interaction: AnswerInteraction | null) {
  // Waiting: no selection, and every button dimmed as the unchosen ones are while sending.
  const selected = interaction === null ? null : snap.selectedChoice;
  // Choices that arrived while an earlier answer is still sending: locked with nothing chosen
  // (only remoteController's earlier-answer lock does this), so they look disabled and say why.
  const lockedForEarlierAnswer = interaction !== null && snap.choiceLocked && selected === null;
  return {
    selected,
    dimOthers: interaction === null || selected !== null || lockedForEarlierAnswer,
    sending:
      interaction !== null &&
      snap.choiceLocked &&
      (snap.selectedChoice !== null || lockedForEarlierAnswer),
    // Movement on only: the camera row takes 104 px, so short windows get compact answer buttons.
    compact: snap.movement !== null,
  };
}

/** The customer quick check: the client's instructions, on every C screen. */
function QuickInstructions({ practice }: { practice: boolean }) {
  return (
    <div className="flex flex-col gap-1 text-center text-sm text-neutral-200">
      {practice && <p className="text-neutral-400">{PRACTICE_LABEL}</p>}
      <p className="text-base font-bold text-neutral-100">{QUICK_GAP_QUESTION}</p>
      <p>{QUICK_GAP_INSTRUCTION}</p>
      <p className="font-bold text-neutral-100">{QUICK_DO_NOT_GUESS}</p>
    </div>
  );
}

function LandoltAnswerScreen({
  snap,
  interaction,
  status,
}: {
  snap: RemoteSnapshot;
  interaction: AnswerInteraction | null;
  status: ReactNode;
}) {
  const { selected, dimOthers, sending, compact } = answerScreenLook(snap, interaction);
  const disabled = interaction === null ? true : interaction.disabled;
  const notSureSelected = selected !== null && selected.kind === "direction_not_sure";
  return (
    <main className="flex flex-1 flex-col gap-3 px-4 py-6">
      {snap.journey === "quick" ? (
        <QuickInstructions practice={snap.practice} />
      ) : (
        <>
          <p className="text-center text-sm text-neutral-400">
            {phonePrompt("landolt", snap.practice)}
          </p>
          {snap.crowded && (
            <p className="text-center text-sm text-neutral-200">{PHONE_C_IGNORE_BARS}</p>
          )}
        </>
      )}
      <p className="min-h-5 text-center text-sm text-neutral-200" aria-live="polite">
        {sending ? "Sending your answer…" : ""}
      </p>
      <div className="mx-auto grid w-full max-w-sm grid-cols-3 grid-rows-3 gap-3">
        {DIRECTION_CELLS.map(({ direction, cell }) => {
          const isSelected =
            selected !== null && selected.kind === "direction" && selected.direction === direction;
          return (
            <button
              key={direction}
              type="button"
              disabled={disabled}
              onClick={
                interaction === null
                  ? undefined
                  : () => {
                      interaction.onAnswer({ kind: "direction", direction });
                    }
              }
              className={`${cell} ${directionButtonClass(isSelected, dimOthers && !isSelected, compact)}`}
            >
              {DIRECTION_BUTTON_LABELS[direction]}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={
          interaction === null
            ? undefined
            : () => {
                interaction.onAnswer({ kind: "direction_not_sure" });
              }
        }
        className={`mx-auto w-full max-w-sm ${choiceButtonClass(
          notSureSelected,
          dimOthers && !notSureSelected,
          "not_sure",
          compact,
        )}`}
      >
        {PHONE_NOT_SURE}
      </button>
      {status}
    </main>
  );
}

function LetterAnswerScreen({
  snap,
  interaction,
  status,
}: {
  snap: RemoteSnapshot;
  interaction: AnswerInteraction | null;
  status: ReactNode;
}) {
  const { selected, dimOthers, sending, compact } = answerScreenLook(snap, interaction);
  const disabled = interaction === null ? true : interaction.disabled;
  return (
    <main className="flex flex-1 flex-col gap-3 px-4 py-6">
      <p className="text-center text-sm text-neutral-400">
        Which letter do you see?
      </p>
      <p
        className="text-center text-sm text-neutral-200 min-h-5"
        aria-live="polite"
      >
        {sending ? "Sending your answer…" : ""}
      </p>
      <div className="grid grid-cols-1 gap-3">
        {snap.choices.map((letter: SloanLetter) => {
          const isSelected =
            selected !== null &&
            selected.kind === "letter" &&
            selected.letter === letter;
          return (
            <button
              key={letter}
              type="button"
              disabled={disabled}
              onClick={
                interaction === null
                  ? undefined
                  : () => {
                      interaction.onAnswer({ kind: "letter", letter });
                    }
              }
              className={choiceButtonClass(isSelected, dimOthers && !isSelected, "letter", compact)}
            >
              {letter}
            </button>
          );
        })}
        <button
          type="button"
          disabled={disabled}
          onClick={
            interaction === null
              ? undefined
              : () => {
                  interaction.onAnswer({ kind: "not_sure" });
                }
          }
          className={choiceButtonClass(
            selected !== null && selected.kind === "not_sure",
            dimOthers && !(selected !== null && selected.kind === "not_sure"),
            "not_sure",
            compact,
          )}
        >
          Not sure
        </button>
      </div>
      {status}
    </main>
  );
}

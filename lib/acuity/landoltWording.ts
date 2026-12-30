/**
 * Wording for the Landolt C test: the staff comparison page, the customer
 * quick check and the phone. Pure values (AGENTS.md rule 1). Letter test
 * wording is reused from its own modules and is never redefined here.
 */

import { metresText, msgScreenCannotShow } from "./distanceSetup";
import type { LandoltDirection } from "./landoltStaircase";

export type LandoltEye = "right" | "left" | "both";

export const LANDOLT_EYES: readonly LandoltEye[] = ["right", "left", "both"];

export const LANDOLT_PAGE_TITLE = "Landolt C comparison test";
export const LANDOLT_STAFF_LINE = "Staff only. The letter test stays unchanged.";
export const EYE_QUESTION = "Which eye are you testing?";
export const EYE_LABELS: Readonly<Record<LandoltEye, string>> = {
  right: "Right eye",
  left: "Left eye",
  both: "Both eyes together",
};
const EYE_COVER_INSTRUCTIONS: Readonly<Record<LandoltEye, string>> = {
  right: "Cover your left eye.",
  left: "Cover your right eye.",
  both: "Keep both eyes open.",
};

/** Said before the first C, on both screens: which eye to cover, or both open. */
export function eyeCoverInstruction(eye: LandoltEye): string {
  return EYE_COVER_INSTRUCTIONS[eye];
}

export const MSG_CHOOSE_EYE = "Choose which eye you’re testing, then press Start.";

/** Isolated: the C alone. Crowded: the C inside four bars (landoltShape.ts). */
export type LandoltCrowding = "isolated" | "crowded";

export const LANDOLT_CROWDINGS: readonly LandoltCrowding[] = ["isolated", "crowded"];
export const CROWDING_QUESTION = "C type";
export const CROWDING_LABELS: Readonly<Record<LandoltCrowding, string>> = {
  isolated: "Isolated C",
  crowded: "Crowded C (with bars)",
};
export const MSG_CHOOSE_CROWDING = "Choose isolated or crowded C.";
/** Value shown after "C type: " on the staff result screen. */
export const CROWDING_RESULT_LABELS: Readonly<Record<LandoltCrowding, string>> = {
  isolated: "Isolated",
  crowded: "Crowded",
};
export const PRACTICE_LABEL = "Practice";

/** The customer quick check, as saved on its run. A staff run has no journey. */
export type LandoltJourney = "quick";

/*
 * The client's own wording for the quick check, used word for word on the
 * computer's start screen and on the phone. One definition each.
 */
export const QUICK_PAGE_TITLE = "Quick Vision Check";
export const QUICK_GAP_QUESTION = "Which way is the gap facing?";
export const QUICK_GAP_INSTRUCTION =
  "Select the direction of the opening in the circle. Ignore the bars surrounding it.";
export const QUICK_DO_NOT_GUESS = "Please don't guess. If you're unsure, select ‘Not sure’.";

const CROWDED_NEEDS_MORE_ROOM = " Or choose Isolated C, which needs less room.";

/**
 * Nothing fits, so the C test cannot start or go on. Isolated: the shared
 * message unchanged. Crowded: the same message, then the smaller option.
 * Quick check: its own message, because a customer has no C type to choose.
 */
export function msgCScreenCannotShow(
  distanceMm: number,
  crowding: LandoltCrowding,
  journey: LandoltJourney | null = null,
): string {
  if (journey === "quick") {
    return `This screen can't show the test at ${metresText(distanceMm)}. Make the browser window full size, then press Start again. If it's already full size, use a larger screen.`;
  }
  const base = msgScreenCannotShow(distanceMm);
  return crowding === "crowded" ? `${base}${CROWDED_NEEDS_MORE_ROOM}` : base;
}

export const RESULT_HEADING = "Result";
export const RESULT_TEST_FLOOR = "6/3 or better";
export const RESULT_BELOW_RANGE = "Below the test’s measurable range";
export const RESULT_INCONSISTENT = "Inconsistent result";

export const SIZE_TABLE_HEADINGS = ["Size", "Cs", "Correct", "Wrong", "Outcome"] as const;
export const OUTCOME_PASSED = "Passed";
export const OUTCOME_FAILED = "Failed";
export const OUTCOME_NOT_FINISHED = "Not finished";

export const START_ANOTHER_TEST = "Start another test";
export const INTERRUPTED_HEADING = "The test was interrupted";
export const INTERRUPTED_TEXT =
  "The page was reloaded, so this test can’t continue. The answers so far are saved.";

/** Copied text from the letter page, which keeps it unexported in TestClient.tsx. */
export const PAIRING_INSTRUCTION =
  "Scan this code with your phone’s camera to use it for your answers.";
export const WAITING_FOR_PHONE = "Waiting for the phone to connect…";
/** Shown in place of the code while the phone of the last test moves to this one by itself. */
export const CONNECTING_PHONE = "Connecting your phone…";
export const DIFFERENT_PHONE_SHOW_CODE = "Using a different phone? Show the code";
export const SETTING_UP = "Setting up…";
export const CHECKING_CALIBRATION = "Checking calibration…";
export const SET_UP_SCREEN_FIRST = "Please set up your screen before the test.";
export const SET_UP_SCREEN_LINK = "Set up your screen";
/** Quick check, directly above Start. The link is followed by a full stop. */
export const DIFFERENT_SCREEN_QUESTION = "Using a different screen from last time?";
export const SET_UP_SCREEN_AGAIN_LINK = "Set up your screen again";
export const MSG_C_NOT_MEASURED = "The C could not be measured on this screen.";
export const MSG_QUICK_C_NOT_MEASURED =
  "The test couldn’t continue on this screen. Make the browser window full size, then start a new test.";

/** The quick check tells the customer what to do next; staff keep the plain fact. */
export function msgCNotMeasured(journey: LandoltJourney | null): string {
  return journey === "quick" ? MSG_QUICK_C_NOT_MEASURED : MSG_C_NOT_MEASURED;
}

/**
 * The letter page says to refresh and carry on, because it resumes. The C page
 * has no resume, so its connection message says to start a new test instead.
 */
export const MSG_C_CONNECTION =
  "The test lost its connection, so it can’t continue. Check the connection, then start a new test.";

export const PHONE_C_LOOK_AT_SCREEN =
  "Look at the large screen and use your phone to choose which way the gap in the C faces.";
export const PHONE_C_PROMPT = "Which way is the gap?";
export const PHONE_C_PRACTICE_PROMPT = "Practice: which way is the gap?";
/** Crowded runs only: under the phone prompt, so a corner between bars is not taken for the gap. */
export const PHONE_C_IGNORE_BARS = "Ignore the bars around the C.";
export const PHONE_C_WAITING_FIRST = "Connected. Waiting for the first C…";
export const PHONE_C_WAITING_NEXT = "Waiting for the next C…";
export const PHONE_NOT_SURE = "Not sure";

export const DIRECTION_BUTTON_LABELS: Readonly<Record<LandoltDirection, string>> = {
  up: "↑ Up",
  left: "← Left",
  right: "→ Right",
  down: "↓ Down",
};

export const DIRECTION_SENT_LABELS: Readonly<Record<LandoltDirection, string>> = {
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
};

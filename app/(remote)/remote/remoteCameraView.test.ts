import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FADE_CLASS } from "@/app/(display)/_shared/useFade";
import {
  PHONE_CAMERA_RESTART_BUTTON,
  PHONE_CAMERA_UNAVAILABLE,
  PHONE_STATUS_GO_BACK,
  PHONE_STATUS_LOST,
} from "@/lib/movement/wording";
import type { CameraFeed, PhoneMovementStatusView } from "./movement/phoneMovement";
import {
  choiceButtonClass,
  COMPACT_CHOICE_CLASS,
  COMPACT_DIRECTION_CLASS,
  directionButtonClass,
  MOVEMENT_BLOCK_CLASS,
  MOVEMENT_ROW_CLASS,
  MovementStatus,
  MovementStatusBox,
  RemoteScreen,
  STATUS_BOX_CLASS,
} from "./RemoteClient";
import { getServerSnapshot, type RemoteSnapshot } from "./remoteController";

const FEED: CameraFeed = {
  latest: () => ({ stream: null, cornersCameraPx: null, frameWidthCameraPx: null, frameHeightCameraPx: null }),
  subscribe: () => () => undefined,
};
const MOVEMENT_ON = (status: PhoneMovementStatusView): RemoteSnapshot["movement"] => ({ status, feed: FEED });

function snapshot(patch: Partial<RemoteSnapshot>): RemoteSnapshot {
  return { ...getServerSnapshot(), sessionId: "s-1", ...patch };
}

function statusMarkup(phase: RemoteSnapshot["phase"], status: PhoneMovementStatusView): string {
  return renderToStaticMarkup(createElement(MovementStatus, { snap: snapshot({ phase, movement: MOVEMENT_ON(status) }) }));
}

function answerMarkup(testMode: RemoteSnapshot["testMode"], movement: RemoteSnapshot["movement"]): string {
  const snap = snapshot({ phase: "choosing", testMode, choices: ["H", "D", "R", "K", "N"], presentationId: "p-1", movement });
  return renderToStaticMarkup(createElement(RemoteScreen, { sessionId: "s-1", snap }));
}

/** CSS px from the Tailwind classes used here (1 unit = 4 px). */
function tokenPx(token: string): number {
  const fixed: Record<string, number> = { "min-h-[88px]": 88 };
  if (token in fixed) {
    return fixed[token]!;
  }
  const match = /^(?:min-h|h|pt|py|gap)-(\d+)$/.exec(token);
  if (match === null) {
    throw new Error(`no height for ${token}`);
  }
  return Number(match[1]) * 4;
}

/** The value of the first class in `classes` starting with `prefix` (no variant). */
function classPx(classes: string, prefix: string): number {
  const token = classes.split(" ").find((entry) => entry.startsWith(`${prefix}-`));
  if (token === undefined) {
    throw new Error(`no ${prefix} in ${classes}`);
  }
  return tokenPx(token);
}

/** The compact min-h value inside a "[@media(max-height:719.98px)]:min-h-N" class. */
function compactPx(compactClass: string): number {
  return tokenPx(compactClass.slice(compactClass.indexOf("]:") + 2));
}

describe("phone movement row: when it is shown", () => {
  it("is not rendered with the switch off, or before the tap", () => {
    for (const phase of ["at_mark", "waiting", "choosing", "sent", "send_failed"] as const) {
      expect(renderToStaticMarkup(createElement(MovementStatus, { snap: snapshot({ phase, movement: null }) }))).toBe("");
    }
    expect(statusMarkup("go_to_mark", "idle")).toBe("");
  });

  it("from the tap: one 96 px row, camera view (96 x 54) on the left, 12 px gap, then the status box", () => {
    const markup = statusMarkup("choosing", "lost");
    expect(markup.startsWith(`<div class="${MOVEMENT_BLOCK_CLASS}"><div class="${MOVEMENT_ROW_CLASS}">`)).toBe(true);
    expect(MOVEMENT_ROW_CLASS).toBe("flex h-24 items-center gap-3");
    expect(markup.indexOf("data-camera-view")).toBeLessThan(markup.indexOf('role="status"'));
    expect(markup).toContain("height:96px;width:54px");
  });
});

describe("phone movement row: fixed for every status", () => {
  const STATUSES: PhoneMovementStatusView[] = ["starting", "ok", "lost", "go-back", "unavailable", "needs-restart"];

  it("the row, the view and the status box are the same for every status, the restart button included", () => {
    for (const status of STATUSES) {
      const markup = statusMarkup("choosing", status);
      expect(markup, status).toContain(`<div class="${MOVEMENT_ROW_CLASS}">`);
      expect(markup, status).toContain("height:96px;width:54px");
      const box = renderToStaticMarkup(createElement(MovementStatusBox, { status }));
      expect(/^<div[^>]*class="([^"]*)"/.exec(box)?.[1]?.startsWith(STATUS_BOX_CLASS), status).toBe(true);
    }
    expect(STATUS_BOX_CLASS).toBe("flex h-full min-w-0 flex-1 items-center");
  });

  it("keeps every wording unchanged", () => {
    const markup = (status: PhoneMovementStatusView) =>
      renderToStaticMarkup(createElement(MovementStatusBox, { status })).replace(/&#x27;/g, "’");
    expect(markup("lost")).toContain(PHONE_STATUS_LOST);
    expect(markup("go-back")).toContain(PHONE_STATUS_GO_BACK);
    expect(markup("unavailable")).toContain(PHONE_CAMERA_UNAVAILABLE);
    expect(markup("needs-restart")).toContain(PHONE_CAMERA_RESTART_BUTTON);
  });

  it("the status line fades by opacity only, with no transition under reduced motion", () => {
    expect(FADE_CLASS).toBe("transition-opacity duration-200 ease-out motion-reduce:transition-none");
    expect(renderToStaticMarkup(createElement(MovementStatusBox, { status: "lost" }))).toContain(FADE_CLASS);
  });
});

describe("compact answer buttons", () => {
  it("are added only with movement on, and only for windows under 720 CSS px tall", () => {
    expect(COMPACT_CHOICE_CLASS).toBe("[@media(max-height:719.98px)]:min-h-12");
    expect(COMPACT_DIRECTION_CLASS).toBe("[@media(max-height:719.98px)]:min-h-16");
    for (const testMode of ["letters", "landolt"] as const) {
      expect(answerMarkup(testMode, null)).not.toContain("max-height");
      expect(answerMarkup(testMode, MOVEMENT_ON("ok"))).toContain("[@media(max-height:719.98px)]:min-h-");
    }
    expect(answerMarkup("letters", MOVEMENT_ON("ok")).split(COMPACT_CHOICE_CLASS).length - 1).toBe(6);
    expect(answerMarkup("landolt", MOVEMENT_ON("ok")).split(COMPACT_DIRECTION_CLASS).length - 1).toBe(4);
    expect(answerMarkup("landolt", MOVEMENT_ON("ok")).split(COMPACT_CHOICE_CLASS).length - 1).toBe(1);
  });

  it("with movement off the class strings are the ones from before", () => {
    expect(choiceButtonClass(false, false, "letter")).toBe(
      "min-h-16 rounded-lg text-3xl font-semibold transition-colors disabled:cursor-not-allowed bg-neutral-100 text-neutral-900 hover:bg-neutral-200 active:bg-neutral-300",
    );
    expect(directionButtonClass(false, false)).toBe(
      "flex min-h-[88px] min-w-[88px] items-center justify-center rounded-lg px-1 text-xl font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed bg-neutral-100 text-neutral-900 hover:bg-neutral-200 active:bg-neutral-300",
    );
  });

  it("tap targets stay at least 44 px", () => {
    expect(compactPx(COMPACT_CHOICE_CLASS)).toBeGreaterThanOrEqual(44);
    expect(compactPx(COMPACT_DIRECTION_CLASS)).toBeGreaterThanOrEqual(44);
  });
});

describe("answer screen heights from the classes", () => {
  // Parts from the classes in RemoteClient.tsx:
  // reconnecting line pt-3 + min-h-5 = 12 + 20 = 32; movement block pt-2 + row h-24 = 8 + 96 = 104;
  // answer main py-6 = 24 + 24; prompt (text-sm) 20; sending line min-h-5 20; gaps gap-3 12.
  const RECONNECT_PX = 12 + 20;
  const MOVEMENT_PX = classPx(MOVEMENT_BLOCK_CLASS, "pt") + classPx(MOVEMENT_ROW_CLASS, "h");
  const MAIN_PADDING_PX = 2 * 24;
  const PROMPT_PX = 20;
  const SENDING_PX = 20;
  const GAP_PX = 12;

  function lettersPx(windowHeightCssPx: number): number {
    const compact = windowHeightCssPx < 720;
    const buttonPx = compact ? compactPx(COMPACT_CHOICE_CLASS) : classPx(choiceButtonClass(false, false, "letter"), "min-h");
    // Prompt, sending line, then 6 buttons (5 letters + Not sure): 3 children of main, 5 gaps in the grid.
    return RECONNECT_PX + MOVEMENT_PX + MAIN_PADDING_PX + PROMPT_PX + GAP_PX + SENDING_PX + GAP_PX + 6 * buttonPx + 5 * GAP_PX;
  }

  function landoltPx(windowHeightCssPx: number): number {
    const compact = windowHeightCssPx < 720;
    const directionPx = compact ? compactPx(COMPACT_DIRECTION_CLASS) : 88;
    const notSurePx = compact ? compactPx(COMPACT_CHOICE_CLASS) : 64;
    // Prompt, sending line, 3 x 3 grid (3 rows, 2 gaps), Not sure: 4 children of main, 3 gaps.
    return (
      RECONNECT_PX + MOVEMENT_PX + MAIN_PADDING_PX + PROMPT_PX + GAP_PX + SENDING_PX + GAP_PX + 3 * directionPx + 2 * GAP_PX + GAP_PX + notSurePx
    );
  }

  it("360 x 640: letters 596 px (44 to spare), Landolt 524 px (116 to spare)", () => {
    expect(MOVEMENT_PX).toBe(104);
    expect(lettersPx(640)).toBe(596);
    expect(landoltPx(640)).toBe(524);
    expect(640 - lettersPx(640)).toBeGreaterThanOrEqual(8);
    expect(640 - landoltPx(640)).toBeGreaterThanOrEqual(8);
  });

  it("412 x 915: full-height buttons, letters 692 px, Landolt 612 px, both fit", () => {
    expect(lettersPx(915)).toBe(692);
    expect(landoltPx(915)).toBe(612);
    expect(lettersPx(915)).toBeLessThanOrEqual(915);
    expect(landoltPx(915)).toBeLessThanOrEqual(915);
  });
});

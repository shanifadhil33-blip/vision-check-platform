import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PHONE_CAMERA_RESTART_BUTTON,
  PHONE_CAMERA_UNAVAILABLE,
  PHONE_STATUS_GO_BACK,
  PHONE_STATUS_LOST,
} from "@/lib/movement/wording";
import type { CameraFeed, PhoneMovementStatusView } from "./movement/phoneMovement";
import { FADE_CLASS, MovementStatus, MovementStatusBox, STATUS_BOX_CLASS } from "./RemoteClient";
import { getServerSnapshot, type RemoteSnapshot } from "./remoteController";

const FEED: CameraFeed = {
  latest: () => ({ stream: null, cornersCameraPx: null, frameWidthCameraPx: null, frameHeightCameraPx: null }),
  subscribe: () => () => undefined,
};

function snapshot(phase: RemoteSnapshot["phase"], movement: RemoteSnapshot["movement"]): RemoteSnapshot {
  return { ...getServerSnapshot(), phase, movement };
}

function statusMarkup(phase: RemoteSnapshot["phase"], status: PhoneMovementStatusView): string {
  return renderToStaticMarkup(createElement(MovementStatus, { snap: snapshot(phase, { status, feed: FEED }) }));
}

/** The class attribute of the first element in the markup. */
function outerClass(markup: string): string {
  return /^<\w+[^>]*?class="([^"]*)"/.exec(markup)?.[1] ?? "";
}

describe("phone camera view: when it is shown", () => {
  it("is not rendered with the switch off", () => {
    for (const phase of ["at_mark", "waiting", "choosing", "sent", "send_failed"] as const) {
      expect(renderToStaticMarkup(createElement(MovementStatus, { snap: snapshot(phase, null) }))).toBe("");
    }
  });

  it("is not rendered before the tap", () => {
    expect(statusMarkup("go_to_mark", "idle")).toBe("");
    expect(statusMarkup("connect", "idle")).toBe("");
  });

  it("is rendered from the tap onwards, 96 CSS px tall, 54 wide, not mirrored, with no outline yet", () => {
    for (const phase of ["at_mark", "waiting", "choosing", "sent", "send_failed"] as const) {
      const markup = statusMarkup(phase, "starting");
      expect(markup).toContain("data-camera-view");
      expect(markup).toContain("height:96px");
      expect(markup).toContain("width:54px");
      expect(markup).not.toContain("scaleX(-1)");
      expect(markup).toContain('visibility="hidden"');
    }
  });
});

describe("phone status box: reserved height", () => {
  const STATUSES: PhoneMovementStatusView[] = ["starting", "ok", "lost", "go-back", "unavailable", "needs-restart"];

  it("is the same box whether a status line shows or not, and for the restart button", () => {
    for (const status of STATUSES) {
      const markup = renderToStaticMarkup(createElement(MovementStatusBox, { status }));
      expect(outerClass(markup).split(" ").slice(0, 2).join(" ")).toBe(STATUS_BOX_CLASS);
    }
    expect(STATUS_BOX_CLASS).toBe("h-14 w-full");
  });

  it("the camera view's box is the same whether a status line shows or not", () => {
    const sizes = STATUSES.map((status) => /style="([^"]*)"/.exec(statusMarkup("choosing", status))?.[1]);
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBe("height:96px;width:54px");
  });

  it("shows each line's wording unchanged, the restart button in the same box", () => {
    expect(renderToStaticMarkup(createElement(MovementStatusBox, { status: "lost" }))).toContain(PHONE_STATUS_LOST);
    expect(renderToStaticMarkup(createElement(MovementStatusBox, { status: "go-back" }))).toContain(
      PHONE_STATUS_GO_BACK,
    );
    expect(
      renderToStaticMarkup(createElement(MovementStatusBox, { status: "unavailable" })).replace(/&#x27;|’/g, "’"),
    ).toContain(PHONE_CAMERA_UNAVAILABLE);
    expect(renderToStaticMarkup(createElement(MovementStatusBox, { status: "needs-restart" }))).toContain(
      PHONE_CAMERA_RESTART_BUTTON,
    );
  });
});

describe("phone status line: fade", () => {
  it("fades by opacity only over 200 ms, and with reduced motion has no transition", () => {
    expect(FADE_CLASS).toBe("transition-opacity duration-200 ease-out motion-reduce:transition-none");
    const markup = renderToStaticMarkup(createElement(MovementStatusBox, { status: "lost" }));
    expect(markup).toContain(FADE_CLASS);
    expect(markup).toContain("motion-reduce:transition-none");
    expect(markup).not.toMatch(/transition-(all|transform|\[)/);
  });
});

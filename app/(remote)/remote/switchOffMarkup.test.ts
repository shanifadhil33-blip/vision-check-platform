import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TestSnapshot } from "@/app/(display)/display/test/testController";
import type { RemoteSnapshot } from "./remoteController";

/**
 * With movement detection off, the phone's screens and the main test page
 * render exactly the markup they rendered at 5441d04 (before the compact
 * answer buttons, the camera row and the hold fade-out). The fixture was
 * recorded from that code by running this file once with RECORD_SWITCH_OFF=1
 * and is never rewritten by a normal run.
 */

let mainSnapshot: TestSnapshot | null = null;
vi.mock("@/app/(display)/display/test/testController", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/(display)/display/test/testController")>();
  return {
    ...original,
    getServerSnapshot: () => mainSnapshot ?? original.getServerSnapshot(),
  };
});

const FIXTURE_PATH = fileURLToPath(new URL("./switchOffMarkup.fixture.json", import.meta.url));
const SESSION_ID = "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f";

async function renders(): Promise<Record<string, string>> {
  const { RemoteScreen, MovementStatus } = await import("./RemoteClient");
  const { getServerSnapshot } = await import("./remoteController");
  const phone = (patch: Partial<RemoteSnapshot>): RemoteSnapshot => ({
    ...getServerSnapshot(),
    sessionId: SESSION_ID,
    movement: null,
    ...patch,
  });
  const screen = (snap: RemoteSnapshot): string =>
    renderToStaticMarkup(createElement("div", null, createElement(MovementStatus, { snap }), createElement(RemoteScreen, { sessionId: SESSION_ID, snap })) as ReactElement);

  const testController = await import("@/app/(display)/display/test/testController");
  const TestClient = (await import("@/app/(display)/display/test/TestClient")).default;
  const main = (patch: Partial<TestSnapshot>): string => {
    mainSnapshot = { ...testController.getServerSnapshot(), ...patch };
    const markup = renderToStaticMarkup(createElement(TestClient));
    mainSnapshot = null;
    return markup;
  };

  return {
    phoneGoToMark: screen(phone({ phase: "go_to_mark" })),
    phoneAtMark: screen(phone({ phase: "at_mark" })),
    phoneWaiting: screen(phone({ phase: "waiting" })),
    phoneLetters: screen(phone({ phase: "choosing", choices: ["H", "D", "R", "K", "N"], presentationId: "p-1" })),
    phoneLettersSelected: screen(
      phone({
        phase: "choosing",
        choices: ["H", "D", "R", "K", "N"],
        presentationId: "p-1",
        selectedChoice: { kind: "letter", letter: "D" },
        choiceLocked: true,
      }),
    ),
    phoneLandolt: screen(phone({ phase: "choosing", testMode: "landolt", presentationId: "p-2" })),
    phoneLandoltPractice: screen(
      phone({ phase: "choosing", testMode: "landolt", practice: true, presentationId: "p-3" }),
    ),
    phoneSendFailed: screen(phone({ phase: "send_failed" })),
    mainInitial: main({}),
  };
}

describe("switch off: markup unchanged", () => {
  it("phone screens and the main test page render exactly the recorded markup", async () => {
    const actual = await renders();
    if (process.env.RECORD_SWITCH_OFF === "1" && !existsSync(FIXTURE_PATH)) {
      writeFileSync(FIXTURE_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const recorded = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Record<string, string>;
    expect(Object.keys(actual)).toEqual(Object.keys(recorded));
    for (const key of Object.keys(recorded)) {
      expect(actual[key], key).toBe(recorded[key]);
    }
  });
});

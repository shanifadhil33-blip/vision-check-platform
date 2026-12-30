/**
 * "Test again": the phone of the finished test joins the new one by itself, so
 * the page says it is connecting instead of showing the code. The real page,
 * controller, store and RPC wrappers against the in-memory server; only the
 * canvas and the QR library are stood in for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Args = Record<string, unknown>;

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  outcome: (() => "ok") as (name: string, args: Record<string, unknown>) => "ok" | "drop" | "hang",
}));

vi.mock("@/lib/db/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://db.example", "anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        const name = String(url).split("/rpc/")[1] ?? "";
        const args = JSON.parse(String(init?.body)) as Args;
        const outcome = hoisted.outcome(name, args);
        if (outcome === "drop") {
          throw new TypeError("Failed to fetch");
        }
        if (outcome === "hang") {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
          });
        }
        const { data, error, status } = await hoisted.server!.rpc(name, args);
        const body = name === "vcp_set_test_mode" ? args.p_test_mode : (error ?? data);
        return new Response(JSON.stringify(body), { status });
      },
    },
  });
  return { getSupabaseBrowserClient: () => client };
});
vi.mock("@/lib/session/channel", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  joinSessionChannel: () => ({ sendNudge: async () => true, leave: () => undefined }),
}));
vi.mock("qrcode", () => ({ default: { toDataURL: async (url: string) => `data:${url}` } }));
vi.mock("./LandoltCanvas", () => ({ LandoltCanvas: () => null }));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});
vi.mock("next/image", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: Record<string, unknown>) =>
      createElement("img", { ...props, unoptimized: undefined }),
  };
});

import { landoltRespondedState, type LandoltRunContext } from "@/lib/session/loopState";
import { createFakeServer, seededRandom } from "@/lib/session/fakeServer.testkit";
import { installTinyDom, TinyNode, type TinyPage } from "./tinyDom.testkit";

const STORED = {
  cssPxPerMm: 4,
  cardWidthCssPx: 342.4,
  devicePixelRatio: 1,
  viewportWidthCssPx: 1280,
  viewportHeightCssPx: 800,
  screenWidthCssPx: 1280,
  screenHeightCssPx: 800,
  userAgent: "test",
  createdAtIso: "2026-12-24T09:00:00.000Z",
  method: "card-id1",
  verifications: [],
};

// Each test loads the page and runs whole tests, which can pass 5 s on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

const CONNECTING = "Connecting your phone…";
const SHOW_CODE = "Using a different phone? Show the code";
const SCAN = "Scan this code with your phone’s camera to use it for your answers.";
const WAITING = "Waiting for the phone to connect…";
const BACK = "Back to the start";

type Audience = "customer" | "staff";

let page: TinyPage;
let act: typeof import("react").act;
let unmount: () => Promise<void>;
let controller: typeof import("./landoltController");
let sessionId = "";
/** True once a QR code has been on the page since the last reset, however short. */
let codeSeen = false;

const text = () => page.root.textContent;
const codes = () => page.root.all("img");
const row = () => hoisted.server!.sessions.get(sessionId)!;

async function later(ms: number): Promise<void> {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
}

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await later(0);
  }
}

async function click(label: string): Promise<void> {
  await act(async () => page.click(page.button(label)));
}

/** Picks a radio, or ticks the distance box (value "on"). React keeps type and value as properties. */
async function choose(value: string): Promise<void> {
  type Input = TinyNode & { type?: string; value?: string; checked?: boolean };
  const input = (page.root.all("input") as Input[]).find((node) =>
    value === "on" ? node.type === "checkbox" : node.value === value,
  )!;
  if (input.checked !== true) {
    input.checked = true;
    await act(async () => page.click(input));
  }
}

async function pressStart(audience: Audience): Promise<void> {
  if (audience === "staff") {
    await choose("both");
    await choose("crowded");
  }
  await choose("glasses");
  await choose("on");
  await click("Start");
  await settle();
  sessionId = controller.getSnapshot().sessionId ?? "";
}

function setTab(state: "hidden" | "visible"): void {
  const doc = page.root.ownerDocument as TinyNode & { visibilityState?: string };
  doc.visibilityState = state;
  doc.emit("visibilitychange");
}

/** The phone opens this session. The page reads it at its next poll. */
function phoneJoins(): void {
  hoisted.server!.write(sessionId, "paired", row().current_state);
}

async function finishTest(): Promise<void> {
  hoisted.server!.write(sessionId, "paired", { ...(row().current_state as object), positionConfirmed: true });
  await later(3000);
  await later(3000);
  await settle();
  for (let i = 0; i < 60 && controller.getSnapshot().phase === "presenting"; i += 1) {
    const s = controller.getSnapshot();
    await act(async () =>
      controller.handleCanvasMeasured({
        drawnTrialIndex: s.currentTrialIndex!,
        drawnDirection: s.currentDirection!,
        drawnStepIndex: s.currentStepIndex!,
        drawnCrowded: true,
        inkBounds: { left: 0, right: 9, top: 0, bottom: 9, widthPx: 9, heightPx: 9 },
        canvasWidthDevicePx: 20,
        canvasHeightDevicePx: 20,
      }),
    );
    await settle();
    const state = row().current_state as {
      trialIndex: number;
      presentationId: string;
      run: LandoltRunContext;
    };
    hoisted.server!.write(
      sessionId,
      "running",
      landoltRespondedState({
        trialIndex: state.trialIndex,
        presentationId: state.presentationId,
        responseId: `r-${String(state.trialIndex)}`,
        responseKind: "direction",
        responseDirection: s.currentDirection!,
        run: state.run,
      }),
    );
    await later(3000);
    await settle();
  }
  expect(controller.getSnapshot()).toMatchObject({ phase: "complete", phoneFollowing: false });
}

async function open(audience: Audience): Promise<void> {
  const react = await import("react");
  act = react.act;
  const { createRoot } = await import("react-dom/client");
  controller = await import("./landoltController");
  const LandoltClient = (await import("./LandoltClient")).default;
  const root = createRoot(page.root as unknown as Element);
  await act(async () => root.render(react.createElement(LandoltClient, { audience })));
  unmount = async () => act(async () => root.unmount());
}

/** Ends the test on screen and presses Test again, then Start. */
async function testAgain(audience: Audience): Promise<void> {
  await finishTest();
  await click(audience === "customer" ? "Test again with a different option" : "Start another test");
  codeSeen = false;
  await pressStart(audience);
}

function expectConnecting(): void {
  expect(controller.getSnapshot()).toMatchObject({ phase: "waiting_for_phone", phoneFollowing: true });
  expect(codes()).toHaveLength(0);
  expect(text()).toContain(CONNECTING);
  expect(text()).not.toContain(SCAN);
  expect(text()).not.toContain(WAITING);
  expect(page.button(SHOW_CODE).getAttribute("class")).toContain("min-h-11");
  page.button(BACK);
}

/** The code of the session on screen, with its instruction, exactly as for a first test. */
function expectCode(): void {
  expect(controller.getSnapshot().phase).toBe("waiting_for_phone");
  expect(codes().map((image) => image.getAttribute("src"))).toEqual([
    `data:https://vision.example/remote?session=${sessionId}`,
  ]);
  expect(text()).toContain(SCAN);
  expect(text()).toContain(WAITING);
  expect(text()).not.toContain(CONNECTING);
  expect(text()).not.toContain(SHOW_CODE);
  page.button(BACK);
}

const isHandover = (name: string, args: Args): boolean =>
  name === "vcp_set_session_state" &&
  typeof (args.p_current_state as Args).nextSessionId === "string";

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T12:00:00.000Z"));
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    return limit.signal;
  });
  vi.spyOn(Math, "random").mockImplementation(seededRandom(20261224));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.resetModules();
  hoisted.server = createFakeServer();
  hoisted.outcome = () => "ok";
  page = installTinyDom();
  page.storage.set("vcp.calibration.v1", JSON.stringify(STORED));
  const insertBefore = TinyNode.prototype.insertBefore;
  vi.spyOn(TinyNode.prototype, "insertBefore").mockImplementation(function (this: TinyNode, node, before) {
    codeSeen ||= [node, ...node.all()].some((n) => n.nodeName === "IMG");
    return insertBefore.call(this, node, before);
  });
});

afterEach(async () => {
  await unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each<Audience>(["customer", "staff"])("Test again on the %s page", (audience) => {
  it("the phone joins at 3 seconds: connecting, then connected, and never a code", async () => {
    await open(audience);
    await pressStart(audience);
    await testAgain(audience);
    expectConnecting();
    expect(page.focused()?.textContent).toBe(CONNECTING);
    // Inside the page's live region, so it is read out.
    const status = page.root.all("div").find((node) => node.getAttribute("role") === "status")!;
    expect(status.contains(page.focused())).toBe(true);
    phoneJoins();
    await later(3000);
    await settle();
    expect(controller.getSnapshot().phase).toBe("ready");
    expect(text()).toContain("Phone connected");
    expect(text()).not.toContain(CONNECTING);
    await later(20_000);
    expect(codeSeen).toBe(false);
  });
});

describe("the phone does not join by itself", () => {
  beforeEach(async () => {
    await open("customer");
    await pressStart("customer");
  });

  it("no code at 9999 ms, the code and the focus on its instruction at 10000 ms", async () => {
    await testAgain("customer");
    await later(9999);
    expectConnecting();
    expect(codeSeen).toBe(false);
    await later(1);
    expectCode();
    expect(page.focused()?.textContent).toBe(SCAN);
  });

  it("the button shows the code at once, and the 10 seconds change nothing afterwards", async () => {
    await testAgain("customer");
    await later(4000);
    await click(SHOW_CODE);
    expectCode();
    expect(page.focused()?.textContent).toBe(SCAN);
    // Focus moved on by the customer: a late timer would take it back.
    page.button(BACK).focus();
    const before = text();
    await later(20_000);
    expect(text()).toBe(before);
    expect(page.focused()?.textContent).toBe(BACK);
  });

  it("after the code, the phone can still join as usual", async () => {
    await testAgain("customer");
    await later(10_000);
    expectCode();
    phoneJoins();
    await later(3000);
    await settle();
    expect(text()).toContain("Phone connected");
  });

  it.each(["drop", "hang"] as const)("the handover save fails (%s): the code at once", async (outcome) => {
    hoisted.outcome = (name, args) => (isHandover(name, args) ? outcome : "ok");
    await testAgain("customer");
    if (outcome === "hang") {
      await later(15_000);
      await settle();
      sessionId = controller.getSnapshot().sessionId!;
    }
    expect(controller.getSnapshot().phoneFollowing).toBe(false);
    expectCode();
    expect(page.focused()?.textContent).toBe(SCAN);
  });

  it("Back during the wait, then a first test: the code at once, and the old 10 seconds do nothing", async () => {
    await testAgain("customer");
    await later(6000);
    await click(BACK);
    await settle();
    expect(controller.getSnapshot()).toMatchObject({ phase: "idle", phoneFollowing: false });
    await pressStart("customer");
    expect(controller.getSnapshot().phoneFollowing).toBe(false);
    expectCode();
    page.button(BACK).focus();
    await later(20_000);
    expectCode();
    expect(page.focused()?.textContent).toBe(BACK);
  });

  it("Back whose saves hang: no code appears while the test is being closed", async () => {
    await testAgain("customer");
    await later(9000);
    codeSeen = false;
    hoisted.outcome = (name) => (name === "vcp_get_session" ? "ok" : "hang");
    await click(BACK);
    await later(14_000);
    expect(controller.getSnapshot().phase).toBe("waiting_for_phone");
    expect(codeSeen).toBe(false);
    await later(60_000);
    expect(controller.getSnapshot()).toMatchObject({ phase: "idle", phoneFollowing: false });
  });

  it("a second Test again gets its own 10 seconds, even after the code was shown", async () => {
    await testAgain("customer");
    await click(SHOW_CODE);
    phoneJoins();
    await testAgain("customer");
    expectConnecting();
    await later(9999);
    expectConnecting();
    await later(1);
    expectCode();
  });

  it("the tab is hidden during the 10 seconds: the code is there on return", async () => {
    await testAgain("customer");
    await later(2000);
    setTab("hidden");
    await later(8000);
    expectCode();
    setTab("visible");
    await settle();
    expectCode();
    expect(page.focused()?.textContent).toBe(SCAN);
  });

  it("the session is closed elsewhere during the wait: the start form with the message, no late code", async () => {
    await testAgain("customer");
    expectConnecting();
    codeSeen = false;
    hoisted.server!.write(sessionId, "abandoned", row().current_state);
    await later(3000);
    await settle();
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", phoneFollowing: false });
    page.button("Start");
    expect(text()).toContain("This test has ended.");
    await later(20_000);
    expect(codeSeen).toBe(false);
  });

  it.each([
    { ending: "stopped", breakIt: () => page.setZoom(1.5) },
    { ending: "error", breakIt: () => (hoisted.outcome = () => "drop") },
  ])("the new test ends as $ending after the phone joined: nothing is following any more", async ({ ending, breakIt }) => {
    await testAgain("customer");
    hoisted.server!.write(sessionId, "paired", { ...(row().current_state as object), positionConfirmed: true });
    await later(3000);
    expect(controller.getSnapshot().phase).toBe("countdown");
    await act(async () => void breakIt());
    await later(10_000);
    await settle();
    expect(controller.getSnapshot()).toMatchObject({ phase: ending, phoneFollowing: false });
  });
});

describe("the first test", () => {
  it.each<Audience>(["customer", "staff"])("%s: the code at once", async (audience) => {
    await open(audience);
    await pressStart(audience);
    expect(controller.getSnapshot().phoneFollowing).toBe(false);
    expectCode();
    expect(page.focused()?.textContent).toBe(SCAN);
  });
});

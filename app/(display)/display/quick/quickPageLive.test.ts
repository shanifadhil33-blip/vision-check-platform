/**
 * The customer page running in the real React client on a small test DOM: which
 * element has the focus after each screen change, busy buttons, and the zoom
 * message that comes and goes by itself. The controller's saves are stood in for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LandoltSnapshot } from "@/app/(display)/display/landolt/landoltController";
import { installTinyDom, type TinyNode, type TinyPage } from "@/app/(display)/display/landolt/tinyDom.testkit";

const store = vi.hoisted(() => ({
  snap: null as unknown,
  listeners: new Set<() => void>(),
  startCalls: 0,
  backCalls: 0,
  finishBack: () => undefined as void,
}));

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
vi.mock("@/app/(display)/display/landolt/landoltController", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/app/(display)/display/landolt/landoltController")>();
  return {
    ...original,
    getSnapshot: () => store.snap ?? original.getServerSnapshot(),
    subscribe: (listener: () => void) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    watchSession: () => undefined,
    closeStraySession: () => undefined,
    dispose: () => undefined,
    start: async () => {
      store.startCalls += 1;
    },
    backToStart: () => {
      store.backCalls += 1;
      return new Promise<void>((resolve) => {
        store.finishBack = resolve;
      });
    },
  };
});

const SESSION_ID = "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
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

let page: TinyPage;
let act: typeof import("react").act;
let unmount: () => Promise<void>;

async function open(calibration: object | null, audience: "staff" | "customer" = "customer"): Promise<void> {
  if (calibration !== null) {
    page.storage.set("vcp.calibration.v1", JSON.stringify(calibration));
  }
  const react = await import("react");
  act = react.act;
  const { createRoot } = await import("react-dom/client");
  const LandoltClient = (await import("@/app/(display)/display/landolt/LandoltClient")).default;
  const root = createRoot(page.root as unknown as Element);
  await act(async () => root.render(react.createElement(LandoltClient, { audience })));
  unmount = async () => act(async () => root.unmount());
}

/** Picks the radio or ticks the checkbox (value "on"). React keeps type and value as properties. */
async function choose(value: string): Promise<void> {
  type Input = TinyNode & { type?: string; value?: string; checked?: boolean };
  const input = (page.root.all("input") as Input[]).find((node) =>
    value === "on" ? node.type === "checkbox" : node.value === value,
  )!;
  input.checked = true;
  await act(async () => page.click(input));
}

async function show(patch: Partial<LandoltSnapshot>): Promise<void> {
  const { getServerSnapshot } = await import("@/app/(display)/display/landolt/landoltController");
  store.snap = { ...getServerSnapshot(), ...patch };
  await act(async () => {
    for (const listener of store.listeners) {
      listener();
    }
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  Object.assign(store, { snap: null, startCalls: 0, backCalls: 0 });
  store.listeners.clear();
  page = installTinyDom();
});

afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

describe("leaving a stopped, failed or waiting screen", () => {
  const RUNNING = { sessionId: SESSION_ID, distanceMm: 3000, eye: "both", qrDataUrl: "data:," } as const;
  it.each([
    { screen: "stopped", snap: { phase: "stopped", stopReason: "window" } as const, label: "Start a new test" },
    {
      screen: "error",
      snap: { ...RUNNING, phase: "error", errorMessage: "An error." } as const,
      label: "Start a new test",
    },
    { screen: "waiting", snap: { ...RUNNING, phase: "waiting_for_phone" } as const, label: "Back to the start" },
    { screen: "ready", snap: { ...RUNNING, phase: "ready" } as const, label: "Back to the start" },
  ])("$screen: busy at once, Setting up… after 300 ms, one press only", async ({ snap, label }) => {
    await open(STORED);
    await show(snap);
    const button = page.button(label);
    expect(button.hasAttribute("aria-busy")).toBe(false);
    // Two presses in the same moment, before the page has drawn again.
    await act(async () => {
      page.click(button);
      page.click(button);
    });
    expect(store.backCalls).toBe(1);
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await act(async () => vi.advanceTimersByTimeAsync(299));
    expect(button.textContent).toBe(label);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(button.textContent).toBe("Setting up…");

    await act(async () => store.finishBack());
    expect(button.textContent).toBe(label);
    expect(button.hasAttribute("disabled")).toBe(false);
    await act(async () => page.click(button));
    expect(store.backCalls).toBe(2);
    await act(async () => store.finishBack());
  });
});

describe("focus after each screen change", () => {
  it.each([
    { snap: { phase: "stopped", stopReason: "zoom" } as const, heading: "The test has stopped" },
    { snap: { phase: "error", sessionId: SESSION_ID, errorMessage: "An error." } as const, heading: "An error." },
    { snap: { phase: "interrupted" } as const, heading: "The test was interrupted" },
    {
      snap: {
        phase: "complete",
        sessionId: SESSION_ID,
        correction: "none",
        result: { kind: "test-floor", stepIndex: -1 },
      } as const,
      heading: "Your result",
    },
  ])("customer: the h1 “$heading” takes the focus", async ({ snap, heading }) => {
    await open(STORED);
    await show(snap);
    expect(page.root.all("h1").map((h1) => h1.textContent)).toEqual([heading]);
    expect(page.focused()?.nodeName).toBe("H1");
    expect(page.focused()?.textContent).toBe(heading);
  });

  it("a Start press with something missing, then a start that fails: the message takes the focus", async () => {
    await open(STORED);
    await act(async () => page.click(page.button("Start")));
    expect(page.focused()?.getAttribute("role")).toBe("alert");
    expect(page.focused()?.textContent).toBe("Choose what you’ll be wearing, then press Start.");

    // Everything chosen: this press starts the test, and the start then fails.
    await choose("glasses");
    await choose("on");
    await act(async () => page.click(page.button("Start")));
    expect(store.startCalls).toBe(1);
    await show({ phase: "creating" });
    expect(page.focused()).toBeNull();
    await show({ phase: "error", errorMessage: "No connection." });
    expect(page.focused()?.getAttribute("role")).toBe("alert");
  });

  it("changing the distance rewrites the message without taking the focus", async () => {
    await open(STORED);
    await choose("glasses");
    await act(async () => page.click(page.button("Start")));
    const message = () => page.root.all("div").find((node) => node.getAttribute("role") === "alert")!;
    expect(message().textContent).toContain("3 metres");
    const link = page.button("I don’t have 3 metres of space");
    link.focus();
    await act(async () => page.click(link));
    expect(message().textContent).toContain("2 metres");
    expect(page.focused()?.nodeName).toBe("BUTTON");
  });
});

describe("the browser zoom on the start page", () => {
  const zoomHeading = "Set zoom to 100% and close any side panel";
  const setUp = "Please set up your screen before the test.";

  it("a good set-up at 110% zoom: the zoom message only, then the start form by itself at 100%", async () => {
    page.setZoom(1.1);
    await open(STORED);
    expect(page.root.textContent).toContain(zoomHeading);
    expect(page.root.textContent).not.toContain(setUp);
    await act(async () => page.setZoom(1));
    expect(page.root.textContent).not.toContain(zoomHeading);
    page.button("Start");
  });

  it("no set-up: the zoom message first, then the set-up message with its link", async () => {
    page.setZoom(1.25);
    await open(null);
    expect(page.root.textContent).toContain(zoomHeading);
    await act(async () => page.setZoom(1));
    expect(page.root.textContent).toBe(`${setUp}Set up your screen`);
    expect(page.root.all("a")[0]!.getAttribute("href")).toBe("/display/calibrate");
  });

  it("staff keep the set-up message at any zoom", async () => {
    page.setZoom(1.1);
    await open(STORED, "staff");
    expect(page.root.textContent).toContain(setUp);
    expect(page.root.textContent).not.toContain(zoomHeading);
  });
});

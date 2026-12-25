/** The screen set-up page in the real React client on a small test DOM: customer texts, and saving blocked while the zoom is wrong. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installTinyDom, type TinyNode, type TinyPage } from "@/app/(display)/display/landolt/tinyDom.testkit";

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: Record<string, unknown>) => createElement("a", props) };
});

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
const ZOOM_HEADING = "Set zoom to 100% and close any side panel";

let page: TinyPage;
let act: typeof import("react").act;
let unmount: () => Promise<void>;

async function mount(element: import("react").ReactElement): Promise<void> {
  const { createRoot } = await import("react-dom/client");
  act = (await import("react")).act;
  const root = createRoot(page.root as unknown as Element);
  await act(async () => root.render(element));
  unmount = async () => act(async () => root.unmount());
}

async function openPage(calibration: object | null, showDiagnostics = false): Promise<string> {
  if (calibration !== null) {
    page.storage.set("vcp.calibration.v1", JSON.stringify(calibration));
  }
  const { createElement } = await import("react");
  const { CalibrateFlow } = await import("./CalibrateFlow");
  await mount(createElement(CalibrateFlow, { showDiagnostics }));
  return page.root.textContent;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  page = installTinyDom();
});

afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

describe("what customers read", () => {
  it("no set-up yet", async () => {
    const text = await openPage(null);
    expect(text).toContain("This screen hasn’t been set up yet. Match a bank card to begin.");
    expect(text).not.toContain("calibration");
  });

  const other = { ...STORED, screenWidthCssPx: 1920 };

  it("a changed screen: two plain lines, no technical reason", async () => {
    const text = await openPage(other);
    expect(text).toContain("Please set up this screen again.Something about this screen has changed since last time.");
    expect(text).not.toContain("alibrat");
  });

  it("a changed screen at the wrong zoom: only the zoom message", async () => {
    page.setZoom(1.1);
    const text = await openPage(other);
    expect(text).not.toContain("Please set up this screen again.");
    expect(text).toContain(ZOOM_HEADING);
  });

  it("diag=1 keeps the technical texts, at any zoom", async () => {
    page.setZoom(1.1);
    const text = await openPage(other, true);
    expect(text).toContain("Calibration is no longer valid on this display.");
    expect(text).toContain("since you calibrated");
    await unmount();
    vi.resetModules();
    page = installTinyDom();
    expect(await openPage(null, true)).toContain("No calibration on this browser yet.");
  });

  it("while the screen is being read", async () => {
    vi.doMock("./useCalibration", () => ({
      useCalibration: () => ({ ready: false, deviceContext: null, outerWidthCssPx: null }),
    }));
    await openPage(null);
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(page.root.textContent).toBe("Checking your screen…");
    vi.doUnmock("./useCalibration");
  });
});

const CONTEXT = {
  devicePixelRatio: 1,
  viewportWidthCssPx: 1280,
  viewportHeightCssPx: 800,
  screenWidthCssPx: 1280,
  screenHeightCssPx: 800,
  userAgent: "test",
};

/** outerWidthCssPx against a 1280 px window: 1280 is 100%, 1408 is 110%, 0 is unknown. */
const ZOOMS = [
  { zoom: "default", outerWidthCssPx: 1280, blocked: false },
  { zoom: "not-default", outerWidthCssPx: 1408, blocked: true },
  { zoom: "unknown", outerWidthCssPx: 0, blocked: false },
];

describe("saving while the zoom is wrong", () => {
  it.each(ZOOMS)("Confirm, zoom $zoom", async ({ outerWidthCssPx, blocked }) => {
    const { createElement } = await import("react");
    const { CardMatcher } = await import("./CardMatcher");
    const onConfirm = vi.fn();
    await mount(
      createElement(CardMatcher, {
        deviceContext: CONTEXT,
        outerWidthCssPx,
        showDiagnostics: false,
        startCardWidthCssPx: 340,
        matchLabel: "Match 1 of 2",
        onConfirm,
      }),
    );
    expect(page.root.textContent.includes(ZOOM_HEADING)).toBe(blocked);
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(page.button("Confirm").hasAttribute("disabled")).toBe(blocked);
    await act(async () => page.click(page.button("Confirm")));
    expect(onConfirm).toHaveBeenCalledTimes(blocked ? 0 : 1);
    expect(page.root.textContent.includes(ZOOM_HEADING)).toBe(blocked);
  });

  it.each(ZOOMS)("ruler Save, zoom $zoom", async ({ outerWidthCssPx, blocked }) => {
    const { createElement } = await import("react");
    const { RulerCalibrate } = await import("./RulerCalibrate");
    const onSave = vi.fn();
    await mount(
      createElement(RulerCalibrate, {
        cssPxPerMmEstimate: 4,
        deviceContext: CONTEXT,
        outerWidthCssPx,
        showDiagnostics: false,
        cardMatchAttempts: [],
        onSave,
        onBack: () => undefined,
      }),
    );
    expect(page.root.textContent.includes(ZOOM_HEADING)).toBe(blocked);
    expect(page.button("Save").hasAttribute("disabled")).toBe(blocked);
    // Enter in the length box submits the form without a click on Save.
    const form = page.root.all("form")[0]!;
    await act(async () =>
      page.root.emit("submit", { type: "submit", target: form, timeStamp: 0, preventDefault: () => undefined }),
    );
    // Not blocked: the empty length is what is wrong. Blocked: nothing is checked or saved.
    expect(page.root.textContent.includes("Type the length in mm")).toBe(!blocked);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("every button and link of the set-up page is at least 44 px high", () => {
  const controls = (): string[] =>
    [...page.root.all("button"), ...page.root.all("a")]
      .filter((node) => !/min-h-1[124]/.test(node.getAttribute("class") ?? ""))
      .map((node) => node.textContent);

  it("matching a card, set up already, matching again with Cancel, and the ruler", async () => {
    await openPage(STORED);
    expect(page.root.textContent).toContain("This screen is set up.");
    expect(controls()).toEqual([]);
    await act(async () => page.click(page.button("Match the card again")));
    page.button("Cancel");
    page.button("Confirm");
    expect(controls()).toEqual([]);
    await act(async () => page.click(page.button("No bank card? Use a ruler instead.")));
    page.button("Save");
    page.button("Back to the card");
    expect(controls()).toEqual([]);
  });

  it("three matches that did not agree", async () => {
    await openPage(null);
    for (const width of ["300", "360", "420"]) {
      const slider = page.root.all("input")[0]! as unknown as TinyNode & { value: string };
      slider.value = width;
      await act(async () =>
        page.root.emit("change", { type: "change", target: slider, timeStamp: 0 }),
      );
      await act(async () => vi.advanceTimersByTimeAsync(500));
      await act(async () => page.click(page.button("Confirm")));
    }
    page.button("Match the card again");
    page.button("Use a ruler instead");
    expect(controls()).toEqual([]);
  });
});

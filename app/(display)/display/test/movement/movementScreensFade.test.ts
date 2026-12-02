import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAIN_PAUSE_LOST_TITLE, MAIN_WAITING_FOR_CAMERA } from "@/lib/movement/wording";
import { FADE_CLASS } from "@/app/(display)/_shared/useFade";
import { FadingHold } from "./MovementScreens";

describe("main screen hold text: fade", () => {
  it("the pause and waiting screens fade by opacity only over 200 ms, starting from transparent", () => {
    for (const hold of ["waiting", "paused-moved", "paused-lost"] as const) {
      const markup = renderToStaticMarkup(createElement(FadingHold, { hold, distanceMm: 3000 }));
      expect(markup.startsWith(`<div class="${FADE_CLASS} opacity-0">`)).toBe(true);
    }
  });

  it("with reduced motion there is no transition", () => {
    expect(FADE_CLASS).toBe("transition-opacity duration-200 ease-out motion-reduce:transition-none");
    expect(FADE_CLASS).not.toMatch(/transition-(all|transform|\[)/);
  });

  it("keeps the wording unchanged", () => {
    expect(renderToStaticMarkup(createElement(FadingHold, { hold: "waiting", distanceMm: 3000 }))).toContain(
      MAIN_WAITING_FOR_CAMERA,
    );
    expect(
      renderToStaticMarkup(createElement(FadingHold, { hold: "paused-lost", distanceMm: 3000 })).replace(/&#x27;/g, "’"),
    ).toContain(MAIN_PAUSE_LOST_TITLE);
  });
});

describe("main screen hold: fade out when it ends", () => {
  it("the ended hold is drawn over the next screen, fading, taking no clicks, hidden under reduced motion", async () => {
    const { HoldFadeOutLayer } = await import("../TestClient");
    const { markerSlot } = await import("@/lib/movement/markerSlot");
    const view = {
      slot: markerSlot({ viewportWidthCssPx: 1280, viewportHeightCssPx: 585, cssPxPerMm: 4.176, devicePixelRatio: 1.5 }),
      hold: "paused-lost" as const,
      letterLayout: null,
      letterDistanceMm: null,
    };
    const shown = renderToStaticMarkup(
      createElement(HoldFadeOutLayer, { hold: { view, devicePixelRatio: 1.5, distanceMm: 3000 }, visible: true }),
    );
    const fading = renderToStaticMarkup(
      createElement(HoldFadeOutLayer, { hold: { view, devicePixelRatio: 1.5, distanceMm: 3000 }, visible: false }),
    );
    expect(shown).toContain(`pointer-events-none fixed inset-0 z-10 motion-reduce:hidden ${FADE_CLASS} opacity-100`);
    expect(fading).toContain(`pointer-events-none fixed inset-0 z-10 motion-reduce:hidden ${FADE_CLASS} opacity-0`);
  });
});

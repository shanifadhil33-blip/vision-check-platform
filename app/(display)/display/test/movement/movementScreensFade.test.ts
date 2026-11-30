import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAIN_PAUSE_LOST_TITLE, MAIN_WAITING_FOR_CAMERA } from "@/lib/movement/wording";
import { FADE_CLASS, FadingHold } from "./MovementScreens";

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

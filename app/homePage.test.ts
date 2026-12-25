import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { metadata } from "./layout";
import HomePage from "./page";

describe("home page", () => {
  it("the site description is the customer's, for search results and link previews", () => {
    expect(metadata.description).toBe(
      "A quick check of your distance vision, using your computer and your phone.",
    );
  });

  it("both help lines are 16 px in the lighter grey", () => {
    const markup = renderToStaticMarkup(createElement(HomePage));
    expect(markup.match(/<p class="text-base text-neutral-300">/g)).toHaveLength(2);
    expect(markup.match(/<p /g)).toHaveLength(2);
  });
});

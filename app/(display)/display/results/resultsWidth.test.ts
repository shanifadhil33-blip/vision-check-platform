import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/db/exportRpc", () => ({ exportTests: vi.fn(), exportAnswers: vi.fn() }));

it("the results page is wide enough for its last column (max-w-5xl)", async () => {
  const { default: ResultsClient } = await import("./ResultsClient");
  const classes = /<main class="([^"]*)"/.exec(renderToStaticMarkup(createElement(ResultsClient)))![1]!;
  expect(classes.split(" ").filter((name) => name.startsWith("max-w-"))).toEqual(["max-w-5xl"]);
});

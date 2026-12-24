import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STAFF_CODE = "TESTONLY-NOT-A-REAL-CODE-1234";

type Response = { data: unknown; error: unknown };

const calls: { fn: string; args: unknown; signal: AbortSignal }[] = [];
let respond: (signal: AbortSignal) => Promise<Response>;

vi.mock("./client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (fn: string, args: unknown) => ({
      abortSignal: (signal: AbortSignal) => {
        calls.push({ fn, args, signal });
        return respond(signal);
      },
    }),
  }),
}));

import { exportAnswers, exportTests } from "./exportRpc";

beforeEach(() => {
  calls.length = 0;
  respond = () => Promise.resolve({ data: [], error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([
  ["exportTests", "vcp_export_tests", exportTests],
  ["exportAnswers", "vcp_export_answers", exportAnswers],
] as const)("%s", (_name, fn, run) => {
  it("a good array is ok, and the call names the right function and sends the code", async () => {
    const rows = [{ test_ref: "3f2a9c1b" }, { test_ref: "aa11bb22" }];
    respond = () => Promise.resolve({ data: rows, error: null });
    expect(await run(STAFF_CODE)).toEqual({ ok: true, data: rows });
    expect(calls.map((call) => [call.fn, call.args])).toEqual([[fn, { p_staff_code: STAFF_CODE }]]);
  });

  it("42501 is refused", async () => {
    respond = () => Promise.resolve({ data: null, error: { code: "42501", message: "not allowed" } });
    expect(await run(STAFF_CODE)).toEqual({ ok: false, kind: "refused" });
  });

  it("another database error is failed", async () => {
    respond = () => Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await run(STAFF_CODE)).toEqual({ ok: false, kind: "failed" });
  });

  it("a call still waiting at 60 seconds is stopped and is failed", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    respond = (signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () =>
          resolve({ data: null, error: { code: "", message: "TimeoutError: signal timed out" } }),
        );
      });
    let settled = false;
    const pending = run(STAFF_CODE).finally(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(timeout.mock.calls).toEqual([[60000]]);
    expect(calls[0]?.signal).toBe(limit.signal);
    expect(settled).toBe(false);
    limit.abort();
    expect(await pending).toEqual({ ok: false, kind: "failed" });
  });

  it.each([
    ["an object", { rows: [] }],
    ["null", null],
    ["empty text", ""],
    ["an array holding something that is not an object", ["text"]],
  ])("%s instead of an array of rows is failed", async (_what, data) => {
    respond = () => Promise.resolve({ data, error: null });
    expect(await run(STAFF_CODE)).toEqual({ ok: false, kind: "failed" });
  });

  it.each([
    ["refusal", () => Promise.resolve({ data: null, error: { code: "42501", message: STAFF_CODE } })],
    ["database error", () => Promise.resolve({ data: null, error: { code: STAFF_CODE, message: STAFF_CODE } })],
    ["thrown error", () => Promise.reject(new Error(`fetch failed for ${STAFF_CODE}`))],
    ["non-array", () => Promise.resolve({ data: { p_staff_code: STAFF_CODE }, error: null })],
  ])("the staff code is not in the result after a %s, even when the server repeats it", async (_what, reply) => {
    respond = reply;
    const result = await run(STAFF_CODE);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(STAFF_CODE);
  });
});

"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { exportAnswers, exportTests } from "@/lib/db/exportRpc";
import {
  ANSWER_COLUMNS,
  TEST_COLUMNS,
  displayCell,
  exportFileName,
  headersOf,
  newestFirst,
  pickColumns,
  rowOf,
  summaryLine,
  type ExportObject,
} from "@/lib/results/columns";
import { toCsv, type CsvCell } from "@/lib/results/csv";

/*
 * Staff results page. The staff code lives only in this component's state:
 * never in the URL, storage, cookies or the console. It is cleared as soon as
 * the results load. Lock clears it and every loaded row, and also runs when the
 * browser keeps the page for Back or Forward.
 */

const HEADING = "Test results";
const STAFF_LINE =
  "Staff only. Enter the staff code to see saved tests and download them for Excel.";
const CODE_LABEL = "Staff code";
const SHOW_BUTTON = "Show results";
const BUSY_TEXT = "Checking\u2026";
const REFUSED_LINE = "That code wasn't accepted. Check it and try again.";
const FAILED_LINE = "Couldn't load the results. Try again. If it keeps happening, contact support.";
const DOWNLOAD_TESTS = "Download tests (CSV)";
const DOWNLOAD_ANSWERS = "Download answers (CSV)";
const LOCK_BUTTON = "Lock";
const EMPTY_LINE = "No saved tests yet.";

const BUSY_TEXT_DELAY_MS = 300;
const DOWNLOAD_URL_LIFETIME_MS = 60000;

const TABLE_COLUMNS = pickColumns(TEST_COLUMNS, [
  "Date",
  "Time (UK)",
  "Test ref",
  "Test type",
  "Eye",
  "Correction",
  "Result",
  "Result type",
]);

const BODY_CLASS = "text-base leading-relaxed text-neutral-300";
const PRIMARY_ACTION_CLASS =
  "min-h-11 rounded bg-sky-600 px-4 py-2 text-base font-medium text-white hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400 aria-disabled:cursor-not-allowed aria-disabled:bg-neutral-700 aria-disabled:text-neutral-400";
const SECONDARY_ACTION_CLASS =
  "min-h-11 rounded border border-neutral-600 px-4 py-2 text-base font-medium text-neutral-100 hover:border-neutral-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400";

type Loaded = {
  tests: ExportObject[];
  answersCount: number;
  testsCsv: string;
  answersCsv: string;
};

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "refused" }
  | { kind: "failed" }
  | { kind: "loaded"; loaded: Loaded };

function cellText(cell: CsvCell): string {
  return cell === null || cell === undefined ? "" : String(cell);
}

function downloadCsv(csv: string, fileName: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), DOWNLOAD_URL_LIFETIME_MS);
}

export default function ResultsClient() {
  const [staffCode, setStaffCode] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [showBusyText, setShowBusyText] = useState(false);

  const codeInputRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const requestIdRef = useRef(0);
  const focusAfterRenderRef = useRef<"code" | "summary" | null>(null);

  const busy = status.kind === "busy";

  useEffect(() => {
    if (!busy) {
      return;
    }
    const timer = setTimeout(() => setShowBusyText(true), BUSY_TEXT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setShowBusyText(false);
    };
  }, [busy]);

  useEffect(() => {
    const target = focusAfterRenderRef.current;
    focusAfterRenderRef.current = null;
    if (target === "code") {
      codeInputRef.current?.focus();
    } else if (target === "summary") {
      summaryRef.current?.focus();
    }
  }, [status]);

  const lock = useCallback((): void => {
    requestIdRef.current += 1;
    setStaffCode("");
    focusAfterRenderRef.current = "code";
    setStatus({ kind: "idle" });
  }, []);

  useEffect(() => {
    // flushSync empties the page before the browser stores it (pagehide) and
    // before it is painted again (pageshow).
    const lockIfKept = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        flushSync(lock);
      }
    };
    window.addEventListener("pagehide", lockIfKept);
    window.addEventListener("pageshow", lockIfKept);
    return () => {
      window.removeEventListener("pagehide", lockIfKept);
      window.removeEventListener("pageshow", lockIfKept);
    };
  }, [lock]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || staffCode.trim().length === 0) {
      return;
    }
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setStatus({ kind: "busy" });

    const [tests, answers] = await Promise.all([exportTests(staffCode), exportAnswers(staffCode)]);
    if (requestIdRef.current !== requestId) {
      return; // Locked while the request was in flight.
    }

    if (!tests.ok || !answers.ok) {
      const refused =
        (!tests.ok && tests.kind === "refused") || (!answers.ok && answers.kind === "refused");
      focusAfterRenderRef.current = "code";
      setStatus({ kind: refused ? "refused" : "failed" });
      return;
    }

    try {
      const loaded: Loaded = {
        tests: newestFirst(tests.data),
        answersCount: answers.data.length,
        testsCsv: toCsv(
          headersOf(TEST_COLUMNS),
          tests.data.map((row) => rowOf(TEST_COLUMNS, row)),
        ),
        answersCsv: toCsv(
          headersOf(ANSWER_COLUMNS),
          answers.data.map((row) => rowOf(ANSWER_COLUMNS, row)),
        ),
      };
      focusAfterRenderRef.current = "summary";
      setStaffCode("");
      setStatus({ kind: "loaded", loaded });
    } catch {
      focusAfterRenderRef.current = "code";
      setStatus({ kind: "failed" });
    }
  }

  const loaded = status.kind === "loaded" ? status.loaded : null;

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-neutral-100">{HEADING}</h1>
        <p className={BODY_CLASS}>{STAFF_LINE}</p>
      </header>

      {loaded === null ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3" noValidate>
          <label htmlFor="staff-code" className="text-base font-medium text-neutral-100">
            {CODE_LABEL}
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={codeInputRef}
              id="staff-code"
              type="password"
              autoComplete="one-time-code"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              value={staffCode}
              onChange={(event) => setStaffCode(event.target.value)}
              aria-describedby="results-status"
              className="min-h-11 w-full max-w-sm rounded border border-neutral-600 bg-neutral-950 px-3 py-2 font-mono text-base text-neutral-100 focus-visible:border-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            />
            <button
              type="submit"
              disabled={!busy && staffCode.trim().length === 0}
              aria-disabled={busy || undefined}
              className={`${PRIMARY_ACTION_CLASS} min-w-36`}
            >
              {busy && showBusyText ? BUSY_TEXT : SHOW_BUTTON}
            </button>
          </div>
          <p id="results-status" aria-live="polite" className={`min-h-7 ${BODY_CLASS}`}>
            {busy && showBusyText && BUSY_TEXT}
            {status.kind === "refused" && REFUSED_LINE}
            {status.kind === "failed" && FAILED_LINE}
          </p>
        </form>
      ) : (
        <section aria-labelledby="results-summary" className="flex min-w-0 flex-col gap-4">
          <p
            ref={summaryRef}
            id="results-summary"
            tabIndex={-1}
            aria-live="polite"
            className="text-base leading-relaxed text-neutral-100 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            {summaryLine(loaded.tests.length, loaded.answersCount)}
          </p>
          <div className="flex flex-wrap gap-3">
            {loaded.tests.length > 0 && (
              <>
                <button
                  type="button"
                  className={PRIMARY_ACTION_CLASS}
                  onClick={() => downloadCsv(loaded.testsCsv, exportFileName("tests", new Date()))}
                >
                  {DOWNLOAD_TESTS}
                </button>
                <button
                  type="button"
                  className={PRIMARY_ACTION_CLASS}
                  onClick={() => downloadCsv(loaded.answersCsv, exportFileName("answers", new Date()))}
                >
                  {DOWNLOAD_ANSWERS}
                </button>
              </>
            )}
            <button type="button" className={SECONDARY_ACTION_CLASS} onClick={lock}>
              {LOCK_BUTTON}
            </button>
          </div>

          {loaded.tests.length === 0 ? (
            <p className={BODY_CLASS}>{EMPTY_LINE}</p>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="Saved tests"
              className="w-full overflow-x-auto rounded border border-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              <table className="w-full border-collapse text-left text-sm text-neutral-100">
                <thead>
                  <tr className="border-b border-neutral-700 bg-neutral-900">
                    {TABLE_COLUMNS.map((column) => (
                      <th
                        key={column.header}
                        scope="col"
                        className="px-3 py-2 font-medium whitespace-nowrap"
                      >
                        {column.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {loaded.tests.map((row, rowIndex) => (
                    <tr
                      key={`${String(row.test_ref)}-${String(row.eye)}-${rowIndex}`}
                      className="border-b border-neutral-800 last:border-b-0"
                    >
                      {TABLE_COLUMNS.map((column) => (
                        <td
                          key={column.header}
                          className="px-3 py-2 whitespace-nowrap tabular-nums"
                        >
                          {cellText(displayCell(column, row))}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExportObject } from "@/lib/results/columns";
import { getSupabaseBrowserClient } from "./client";
import type { Database, Json } from "./types";

/**
 * Typed wrappers for the two staff export RPCs added by migration
 * 20261221120000_vcp_results_export. Both take the staff code and return a
 * jsonb array; a wrong or missing code raises SQLSTATE 42501.
 *
 * supabase-js rpc() without { get: true } or { head: true } sends a POST with
 * the arguments as the JSON body (node_modules/@supabase/postgrest-js/src/
 * PostgrestClient.ts, rpc), so the code never goes into a URL.
 *
 * The code is never put into a result, an error or a log. A failure carries
 * only its kind. A call that takes longer than EXPORT_TIMEOUT_MS is stopped and
 * comes back as failed.
 */

const EXPORT_TIMEOUT_MS = 60000;

export type ExportErrorKind = "refused" | "failed";

export type ExportResult =
  | { ok: true; data: ExportObject[] }
  | { ok: false; kind: ExportErrorKind };

type ExportFunctions = {
  vcp_export_tests: { Args: { p_staff_code: string }; Returns: Json };
  vcp_export_answers: { Args: { p_staff_code: string }; Returns: Json };
};

type ExportDatabase = {
  public: Omit<Database["public"], "Functions"> & {
    Functions: Database["public"]["Functions"] & ExportFunctions;
  };
};

/** The anon-key browser client from ./client under a wider type. Nothing new is created. */
function exportClient(): SupabaseClient<ExportDatabase> {
  return getSupabaseBrowserClient() as unknown as SupabaseClient<ExportDatabase>;
}

function isExportObject(value: unknown): value is ExportObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorCode(error: unknown): string | null {
  if (error !== null && typeof error === "object" && "code" in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}

async function callExport(
  fn: keyof ExportFunctions,
  staffCode: string,
): Promise<ExportResult> {
  try {
    const { data, error } = await exportClient()
      .rpc(fn, { p_staff_code: staffCode })
      .abortSignal(AbortSignal.timeout(EXPORT_TIMEOUT_MS));
    if (error) {
      return { ok: false, kind: errorCode(error) === "42501" ? "refused" : "failed" };
    }
    if (!Array.isArray(data)) {
      return { ok: false, kind: "failed" };
    }
    const rows: ExportObject[] = [];
    for (const item of data as unknown[]) {
      if (!isExportObject(item)) {
        return { ok: false, kind: "failed" };
      }
      rows.push(item);
    }
    return { ok: true, data: rows };
  } catch {
    return { ok: false, kind: "failed" };
  }
}

export function exportTests(staffCode: string): Promise<ExportResult> {
  return callExport("vcp_export_tests", staffCode);
}

export function exportAnswers(staffCode: string): Promise<ExportResult> {
  return callExport("vcp_export_answers", staffCode);
}

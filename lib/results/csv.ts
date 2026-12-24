/**
 * CSV text for Excel. Pure: no React, no DOM, no browser APIs.
 *
 * UTF-8 byte order mark first (so Excel reads accents correctly), comma
 * separator, CRLF line endings, a header row, and a field is quoted only when
 * it contains a comma, a double quote, CR or LF (quotes inside are doubled).
 * null and undefined become an empty cell.
 *
 * Formula guard: a TEXT cell whose first character is = + - @ tab or CR gets a
 * leading apostrophe, so Excel shows it as text instead of running it.
 * Numbers are never guarded: -0.1 stays -0.1.
 */

export type CsvCell = string | number | null | undefined;

export const CSV_BOM = "\uFEFF";
export const CSV_LINE_END = "\r\n";

const FORMULA_START = new Set(["=", "+", "-", "@", "\t", "\r"]);
const NEEDS_QUOTES = /[",\r\n]/;

/** Text only. A leading apostrophe stops Excel reading the cell as a formula. */
export function guardFormula(text: string): string {
  const first = text.charAt(0);
  return FORMULA_START.has(first) ? `'${text}` : text;
}

export function escapeField(text: string): string {
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One cell as CSV text. The guard runs only on strings, never on numbers. */
export function formatCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) {
    return "";
  }
  if (typeof cell === "number") {
    return Number.isFinite(cell) ? String(cell) : "";
  }
  return escapeField(guardFormula(cell));
}

/**
 * Whole file text, BOM included. Throws if any row's length differs from the
 * header's, so a shifted column fails loudly instead of landing in Excel.
 */
export function toCsv(headers: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [headers.map(formatCell).join(",")];
  rows.forEach((row, rowIndex) => {
    if (row.length !== headers.length) {
      throw new Error(
        `CSV row ${rowIndex + 1} has ${row.length} cells, expected ${headers.length}`,
      );
    }
    lines.push(row.map(formatCell).join(","));
  });
  return CSV_BOM + lines.join(CSV_LINE_END) + CSV_LINE_END;
}

import { describe, expect, it } from "vitest";
import { CSV_BOM, escapeField, formatCell, guardFormula, toCsv } from "./csv";

describe("toCsv", () => {
  it("worked example 1: BOM, header, quoted comma and doubled quotes, CRLF after every line", () => {
    expect(toCsv(["A", "B"], [["x,y", 'he said "hi"']])).toBe(
      '\uFEFFA,B\r\n"x,y","he said ""hi"""\r\n',
    );
  });

  it("starts with the UTF-8 byte order mark", () => {
    expect(toCsv(["A"], []).startsWith(CSV_BOM)).toBe(true);
    expect(CSV_BOM).toBe("\uFEFF");
  });

  it("with no rows gives the header line only", () => {
    expect(toCsv(["A", "B"], [])).toBe("\uFEFFA,B\r\n");
  });

  it("writes null and undefined as empty cells", () => {
    expect(toCsv(["A", "B", "C"], [[null, undefined, "z"]])).toBe("\uFEFFA,B,C\r\n,,z\r\n");
  });

  it("throws when a row is shorter than the header", () => {
    expect(() => toCsv(["A", "B"], [["only one"]])).toThrow(
      "CSV row 1 has 1 cells, expected 2",
    );
  });

  it("throws when a row is longer than the header", () => {
    expect(() => toCsv(["A"], [["ok"], ["x", "y"]])).toThrow("CSV row 2 has 2 cells, expected 1");
  });
});

describe("guardFormula", () => {
  it("worked example 2: =SUM(A1) gets exactly one leading apostrophe", () => {
    expect(guardFormula("=SUM(A1)")).toBe("'=SUM(A1)");
  });

  it("worked example 2: -cmd gets a leading apostrophe", () => {
    expect(guardFormula("-cmd")).toBe("'-cmd");
  });

  it("worked example 2: Mozilla/5.0 is unchanged", () => {
    expect(guardFormula("Mozilla/5.0 (Windows NT 10.0)")).toBe("Mozilla/5.0 (Windows NT 10.0)");
  });

  it.each(["+1", "@cmd", "\tx", "\rx"])("guards text starting with %j", (value) => {
    expect(guardFormula(value)).toBe(`'${value}`);
  });

  it("leaves a sign that is not the first character alone", () => {
    expect(guardFormula("a=b")).toBe("a=b");
  });

  it("leaves an empty string alone", () => {
    expect(guardFormula("")).toBe("");
  });
});

describe("formatCell", () => {
  it("worked example 2: number -0.1 stays -0.1", () => {
    expect(formatCell(-0.1)).toBe("-0.1");
  });

  it("never guards a negative number", () => {
    expect(formatCell(-3)).toBe("-3");
  });

  it("guards text that looks like a negative number", () => {
    expect(formatCell("-0.1")).toBe("'-0.1");
  });

  it("writes a non-finite number as empty", () => {
    expect(formatCell(Number.NaN)).toBe("");
    expect(formatCell(Number.POSITIVE_INFINITY)).toBe("");
  });

  it("guards first, then quotes: a guarded CR cell is quoted", () => {
    expect(formatCell("\rx")).toBe("\"'\rx\"");
  });

  it("guarded text with a comma is quoted with the apostrophe inside", () => {
    expect(formatCell("=A1,B1")).toBe("\"'=A1,B1\"");
  });
});

describe("escapeField", () => {
  it("leaves plain text unquoted", () => {
    expect(escapeField("plain text")).toBe("plain text");
  });

  it.each([
    ["a,b", '"a,b"'],
    ['a"b', '"a""b"'],
    ["a\rb", '"a\rb"'],
    ["a\nb", '"a\nb"'],
  ])("quotes %j", (value, expected) => {
    expect(escapeField(value)).toBe(expected);
  });
});

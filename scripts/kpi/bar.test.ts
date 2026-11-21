import { describe, expect, it } from "vitest";

import { barIsPercent, evaluateBar, formatBar, parseBar } from "./bar.js";
import { kpiTable } from "./lines.js";

describe("parseBar", () => {
  it("reads a limit in every way the spec writes it", () => {
    expect(parseBar("<=10")).toEqual({ kind: "compare", op: "<=", limit: 10, percent: false });
    expect(parseBar("≤10")).toEqual(parseBar("<=10"));
    expect(parseBar("≤ 4.5")).toEqual({ kind: "compare", op: "<=", limit: 4.5, percent: false });
    expect(parseBar(">=27")).toEqual({ kind: "compare", op: ">=", limit: 27, percent: false });
    expect(parseBar("≥27")).toEqual(parseBar(">=27"));
    expect(parseBar("<4")).toMatchObject({ op: "<", limit: 4 });
    expect(parseBar("> 0")).toMatchObject({ op: ">", limit: 0 });
  });

  it("reads percentages as percent points", () => {
    expect(parseBar("≤2 %")).toEqual({ kind: "compare", op: "<=", limit: 2, percent: true });
    expect(parseBar(">=80%")).toEqual({ kind: "compare", op: ">=", limit: 80, percent: true });
    expect(parseBar("=100%")).toEqual({ kind: "compare", op: "=", limit: 100, percent: true });
    expect(barIsPercent(parseBar("<=3%"))).toBe(true);
    expect(barIsPercent(parseBar("<=3"))).toBe(false);
  });

  it("reads an exact value, with or without the sign", () => {
    expect(parseBar("=0")).toEqual({ kind: "compare", op: "=", limit: 0, percent: false });
    expect(parseBar("0")).toEqual(parseBar("=0"));
    expect(parseBar("==0")).toEqual(parseBar("=0"));
  });

  it("reads ranges with any of the separators", () => {
    const range = { kind: "range", min: 4, max: 9, percent: false };
    expect(parseBar("4..9")).toEqual(range);
    expect(parseBar("4-9")).toEqual(range);
    expect(parseBar("4 – 9")).toEqual(range);
    expect(parseBar("4 to 9")).toEqual(range);
    expect(parseBar("75..90%")).toEqual({ kind: "range", min: 75, max: 90, percent: true });
    expect(() => parseBar("9..4")).toThrow("backwards");
  });

  it("reads minutes written as mm:ss", () => {
    expect(parseBar("≤10:00")).toMatchObject({ op: "<=", limit: 10 });
    expect(parseBar("<=4:30")).toMatchObject({ limit: 4.5 });
  });

  it("reads pass and every way of saying there is no bar", () => {
    expect(parseBar("pass")).toEqual({ kind: "pass" });
    expect(parseBar(" Pass ")).toEqual({ kind: "pass" });
    for (const text of ["reported", "Reported", "—", "-", "", "  ", "n/a"])
      expect(parseBar(text)).toEqual({ kind: "none" });
  });

  it("refuses anything else, naming the text", () => {
    for (const text of ["fast", "<=", "<=ten", "10 minutes", "<=1,5", "≈3"])
      expect(() => parseBar(text)).toThrow(`Not a bar: "${text}"`);
  });
});

describe("formatBar", () => {
  it("writes a canonical string that parses back to the same bar", () => {
    for (const text of [
      "<=10",
      "≥80 %",
      "=0",
      "4-9",
      "75..90%",
      "pass",
      "reported",
      "<4.5",
      ">0"
    ]) {
      const bar = parseBar(text);
      expect(parseBar(formatBar(bar))).toEqual(bar);
    }
    expect(formatBar(parseBar("≤ 10:00"))).toBe("<=10");
    expect(formatBar(parseBar("≥ 80 %"))).toBe(">=80%");
    expect(formatBar(parseBar("0"))).toBe("=0");
    expect(formatBar(parseBar("4 to 9"))).toBe("4..9");
    expect(formatBar(parseBar("—"))).toBe("reported");
  });

  it("is what every bar of the KPI table already is", () => {
    for (const [id, row] of Object.entries(kpiTable))
      expect(formatBar(parseBar(row.bar)), id).toBe(row.bar);
  });
});

describe("evaluateBar", () => {
  it("judges limits inclusively or not", () => {
    expect(evaluateBar(parseBar("<=10"), 10)).toBe(true);
    expect(evaluateBar(parseBar("<=10"), 10.01)).toBe(false);
    expect(evaluateBar(parseBar("<10"), 10)).toBe(false);
    expect(evaluateBar(parseBar(">=80%"), 80)).toBe(true);
    expect(evaluateBar(parseBar(">=80%"), 79.9)).toBe(false);
    expect(evaluateBar(parseBar(">0"), 0)).toBe(false);
    expect(evaluateBar(parseBar(">0"), 0.1)).toBe(true);
  });

  it("tolerates the rounding of a figure at the bar", () => {
    expect(evaluateBar(parseBar("<=3%"), 3.0000000001)).toBe(true);
    expect(evaluateBar(parseBar("=0"), 1e-12)).toBe(true);
    expect(evaluateBar(parseBar("=0"), 0.001)).toBe(false);
  });

  it("judges ranges at both ends", () => {
    const bar = parseBar("4..9");
    expect([3.9, 4, 6, 9, 9.1].map((value) => evaluateBar(bar, value))).toEqual([
      false,
      true,
      true,
      true,
      false
    ]);
  });

  it("judges pass as the value 1 and reports judge nothing", () => {
    expect(evaluateBar(parseBar("pass"), 1)).toBe(true);
    expect(evaluateBar(parseBar("pass"), 0)).toBe(false);
    expect(evaluateBar(parseBar("reported"), 12345)).toBeNull();
  });
});

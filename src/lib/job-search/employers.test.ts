import { describe, expect, it } from "vitest";

import { EMPLOYERS_MOST, employersFromText, excludedEmployer, leftOutLine } from "./employers";

describe("employers to leave out (#236)", () => {
  const list = ["Deloitte", "EY", "Bain", "Ernst & Young", "PwC", "Société Générale", "McKinsey & Company"];

  it("matches the company by whole words, in any case, with or without accents and punctuation", () => {
    expect(excludedEmployer("Deloitte Consulting GmbH", list)).toBe("Deloitte");
    expect(excludedEmployer("deloitte", list)).toBe("Deloitte");
    expect(excludedEmployer("EY", list)).toBe("EY");
    expect(excludedEmployer("EY-Parthenon", list)).toBe("EY");
    expect(excludedEmployer("Ernst and Young LLP", list)).toBe("Ernst & Young");
    expect(excludedEmployer("SOCIETE GENERALE S.A.", list)).toBe("Société Générale");
    expect(excludedEmployer("McKinsey and Company, Inc.", list)).toBe("McKinsey & Company");
    expect(excludedEmployer("PwC Deutschland", list)).toBe("PwC");
  });

  it("never matches part of a word, or another employer", () => {
    expect(excludedEmployer("Honeywell", list)).toBeNull();
    expect(excludedEmployer("Bainbridge Partners", list)).toBeNull();
    expect(excludedEmployer("Keyence", list)).toBeNull();
    expect(excludedEmployer("Northwind Studio", list)).toBeNull();
    // Two words have to come in a row.
    expect(excludedEmployer("Ernst Brothers and Young Sons", list)).toBeNull();
    // There's no table of other names: PricewaterhouseCoopers isn't on the list, so it stays.
    expect(excludedEmployer("PricewaterhouseCoopers", list)).toBeNull();
  });

  it("matches nothing without a company, or without a list", () => {
    expect(excludedEmployer("", list)).toBeNull();
    expect(excludedEmployer(null, list)).toBeNull();
    expect(excludedEmployer("Deloitte", [])).toBeNull();
    expect(excludedEmployer("Deloitte", ["", "  ", "&"])).toBeNull();
  });

  it("reads the list as typed: a name a line, each once, at most a hundred", () => {
    expect(employersFromText("Deloitte\n  KPMG  \n\ndeloitte\nErnst & Young\nErnst and Young\n")).toEqual(["Deloitte", "KPMG", "Ernst & Young"]);
    expect(employersFromText("")).toEqual([]);
    expect(employersFromText(" \n\t\n")).toEqual([]);
    const many = Array.from({ length: 150 }, (_, index) => `Employer ${index}`).join("\n");
    expect(employersFromText(many)).toHaveLength(EMPLOYERS_MOST);
    expect(employersFromText("x".repeat(300))[0]).toHaveLength(100);
  });

  it("says how many were left out, and nothing for none", () => {
    expect(leftOutLine(3)).toBe("3 left out by your employer list");
    expect(leftOutLine(1)).toBe("1 left out by your employer list");
    expect(leftOutLine(0)).toBe("");
  });
});

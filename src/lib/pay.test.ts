import { describe, expect, it } from "vitest";

import { currencyOf, payFrom, payFromText, payLabel, paySchema, periodOf } from "./pay";

describe("a salary as numbers (E37-3, public issue 113)", () => {
  it("knows the period a portal names, in its own words, and none when it names two", () => {
    for (const [word, period] of [
      ["a year", "year"], ["YEAR", "year"], ["yearly", "year"], ["annual", "year"], ["per-year-salary", "year"], ["pro Jahr", "year"], ["p.a.", "year"], ["par an", "year"],
      ["a month", "month"], ["MONTH", "month"], ["monthly", "month"], ["pro Monat", "month"], ["per-month-salary", "month"],
      ["a week", "week"], ["weekly", "week"],
      ["a day", "day"], ["per-day-wage", "day"], ["daily", "day"],
      ["an hour", "hour"], ["HOUR", "hour"], ["hourly", "hour"], ["per-hour-wage", "hour"], ["/hr", "hour"],
    ] as const) expect(periodOf(word), word).toBe(period);
    for (const word of ["", "   ", "sometime", null, undefined, "$50 an hour, about $100k a year"]) expect(periodOf(word), String(word)).toBeNull();
  });

  it("knows a currency by its code or its sign, and none when it could be two", () => {
    for (const [written, code] of [["EUR", "EUR"], ["eur", "EUR"], ["€", "EUR"], ["£", "GBP"], ["$", "USD"], ["US$", "USD"], ["CA$", "CAD"], ["A$", "AUD"], ["CHF", "CHF"], ["zł", "PLN"], ["₹", "INR"]] as const) {
      expect(currencyOf(written), written).toBe(code);
    }
    expect(currencyOf("")).toBe("");
    expect(currencyOf(null)).toBe("");
    expect(currencyOf("€ or $")).toBe("");
    // The yen and the yuan share a sign.
    expect(currencyOf("¥")).toBe("");
  });

  it("brings amounts to a year, by the period they were given for", () => {
    expect(payFrom({ min: 60000, max: 75000, currency: "EUR", period: "year" })).toEqual({ min: 60000, max: 75000, currency: "EUR", period: "year" });
    expect(payFrom({ min: 4000, max: 5500, currency: "eur", period: "month" })).toEqual({ min: 48000, max: 66000, currency: "EUR", period: "month" });
    expect(payFrom({ min: 1000, max: null, currency: "GBP", period: "week" })).toEqual({ min: 52000, max: null, currency: "GBP", period: "week" });
    expect(payFrom({ min: 400, max: 400, currency: "", period: "day" })).toEqual({ min: 104000, max: 104000, currency: "", period: "day" });
    expect(payFrom({ min: 45.5, max: null, currency: "USD", period: "hour" })).toEqual({ min: 94640, max: null, currency: "USD", period: "hour" });
    // Backwards is still a range.
    expect(payFrom({ min: 75000, max: 60000, currency: "EUR", period: "year" })).toMatchObject({ min: 60000, max: 75000 });
  });

  it("keeps nothing without a period, without an amount, or with one that can't be right", () => {
    expect(payFrom({ min: 60000, max: 75000, currency: "EUR", period: null })).toBeNull();
    expect(payFrom({ min: null, max: null, currency: "EUR", period: "year" })).toBeNull();
    expect(payFrom({ min: 0, max: 0, currency: "EUR", period: "year" })).toBeNull();
    expect(payFrom({ min: Number.NaN, max: null, currency: "EUR", period: "year" })).toBeNull();
    expect(payFrom({ min: 5_000_000_000, max: null, currency: "IRR", period: "year" })).toBeNull();
    // A zero end is no end.
    expect(payFrom({ min: 0, max: 80000, currency: "EUR", period: "year" })).toEqual({ min: null, max: 80000, currency: "EUR", period: "year" });
  });

  it("reads a salary written as text when there's no doubt", () => {
    const read = (text: string) => payFromText(text);
    expect(read("EUR 60,000–75,000 a year")).toEqual({ min: 60000, max: 75000, currency: "EUR", period: "year" });
    expect(read("$120K–$150K a year")).toEqual({ min: 120000, max: 150000, currency: "USD", period: "year" });
    expect(read("£55k - £65k per annum")).toEqual({ min: 55000, max: 65000, currency: "GBP", period: "year" });
    expect(read("40–60k EUR yearly")).toEqual({ min: 40000, max: 60000, currency: "EUR", period: "year" });
    expect(read("€4.000 - €5.500 pro Monat")).toEqual({ min: 48000, max: 66000, currency: "EUR", period: "month" });
    expect(read("60 000 – 75 000 € pro Jahr")).toEqual({ min: 60000, max: 75000, currency: "EUR", period: "year" });
    expect(read("$45/hr")).toEqual({ min: 93600, max: 93600, currency: "USD", period: "hour" });
    expect(read("25.50 an hour")).toEqual({ min: 53040, max: 53040, currency: "", period: "hour" });
    expect(read("CA$90,000 a year")).toEqual({ min: 90000, max: 90000, currency: "CAD", period: "year" });
    expect(read("Up to £70,000 per year")).toEqual({ min: null, max: 70000, currency: "GBP", period: "year" });
    expect(read("From €60k a year")).toEqual({ min: 60000, max: null, currency: "EUR", period: "year" });
    expect(read("1.500,00 € monatlich")).toEqual({ min: 18000, max: 18000, currency: "EUR", period: "month" });
  });

  it("leaves text as text when it could be read more than one way", () => {
    for (const text of [
      "",
      "Competitive",
      // No period: a month or a year?
      "60,000",
      "EUR 60,000–75,000",
      // Two periods, three numbers, a percentage, two currencies.
      "$50 an hour, about $100k a year",
      "60,000–75,000 a year plus 5,000 sign-on",
      "40–60k a year plus 10% bonus",
      // A range too wide to be one: the second number is a year.
      "60,000 a year from 2026",
      "x".repeat(300),
    ]) expect(payFromText(text), text).toBeNull();
    // Two currencies: the amounts are read, the currency isn't.
    expect(payFromText("€60,000 or $65,000 a year")).toEqual({ min: 60000, max: 65000, currency: "", period: "year" });
  });

  it("checks what a posting carries, and writes it for a filter", () => {
    expect(paySchema.safeParse({ min: 60000, max: null, currency: "EUR", period: "year" }).success).toBe(true);
    expect(paySchema.safeParse({ min: 60000, max: null, currency: "", period: "month" }).success).toBe(true);
    expect(paySchema.safeParse({ min: -1, max: null, currency: "EUR", period: "year" }).success).toBe(false);
    expect(paySchema.safeParse({ min: 60000.5, max: null, currency: "EUR", period: "year" }).success).toBe(false);
    expect(paySchema.safeParse({ min: 60000, max: null, currency: "euro", period: "year" }).success).toBe(false);
    expect(payLabel({ min: 60000, max: 75000, currency: "EUR", period: "year" })).toBe("EUR 60,000–75,000 a year");
    expect(payLabel({ min: 60000, max: 60000, currency: "", period: "month" })).toBe("60,000 a year");
    expect(payLabel({ min: 60000, max: null, currency: "EUR", period: "year" })).toBe("EUR from 60,000 a year");
    expect(payLabel({ min: null, max: 70000, currency: "GBP", period: "year" })).toBe("GBP up to 70,000 a year");
  });
});

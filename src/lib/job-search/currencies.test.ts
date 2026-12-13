import { describe, expect, it } from "vitest";

import { COUNTRIES } from "./countries";
import { currencyOfCountry } from "./currencies";

describe("the currency of the country a search looks in (E37-4)", () => {
  it("knows it by the country's code, in any case", () => {
    for (const [country, currency] of [["de", "EUR"], ["NL", "EUR"], ["hr", "EUR"], ["bg", "EUR"], ["gb", "GBP"], ["us", "USD"], ["ca", "CAD"], ["ch", "CHF"], ["li", "CHF"], ["pl", "PLN"], ["se", "SEK"], ["in", "INR"], ["jp", "JPY"], ["ae", "AED"], ["au", "AUD"], ["nz", "NZD"], ["za", "ZAR"], ["br", "BRL"], ["mx", "MXN"], ["sg", "SGD"]] as const) {
      expect(currencyOfCountry(country), country).toBe(currency);
    }
  });

  it("has none for no country, one that isn't, or one without a currency of its own here", () => {
    for (const country of ["", "  ", null, undefined, "zz", "germany", "aq"]) expect(currencyOfCountry(country), String(country)).toBe("");
  });

  it("gives nearly every country in the search form one currency, as a code", () => {
    const without = COUNTRIES.filter((country) => !currencyOfCountry(country.code)).map((country) => country.code);
    // Antarctica has none, and these few use more than one or another's without saying which.
    expect(without.length).toBeLessThan(12);
    for (const country of COUNTRIES) expect(currencyOfCountry(country.code), country.code).toMatch(/^([A-Z]{3})?$/);
  });
});

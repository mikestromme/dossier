import { describe, expect, it } from "vitest";

import { cached, CACHE_TTL_MS, clearJobSearchCache, remember } from "./cache";
import { countryCodeFor, countryName, COUNTRIES } from "./countries";
import { jobSearchError } from "./errors";
import {
  DEFAULT_FILTERS,
  defaultSearch,
  describeSearch,
  experienceRangeAskedFor,
  EMPTY_QUERY,
  fitsPay,
  libraryFromParams,
  libraryHref,
  SALARY_STEPS,
  showsForSalary,
  foundPostingSchema,
  latestRole,
  linkKey,
  postedAgo,
  postingKey,
  postingText,
  payAskedLabel,
  queryFromParams,
  safeLink,
  searchChips,
  searchHref,
  searchQuerySchema,
  viewFromParams,
  viewHref,
} from "./search";

describe("search in the URL", () => {
  it("round-trips a search", () => {
    const query = { keywords: "product designer", place: "Hamburg", country: "de", radiusKm: 50 as const, remoteOnly: true, postedWithin: "week" as const };
    const href = searchHref(query);
    expect(href).toBe("/jobs?q=product+designer&where=Hamburg&country=de&radius=50&remote=1&posted=week");
    expect(queryFromParams(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual(query);
  });

  it("leaves defaults out of the URL", () => {
    expect(searchHref({ ...EMPTY_QUERY, keywords: "nurse" })).toBe("/jobs?q=nurse");
    // The level (public issue 59): in the address when it's asked for, and read back; "any" is the same as none.
    expect(searchHref({ ...EMPTY_QUERY, keywords: "nurse", experience: "senior" })).toBe("/jobs?q=nurse&level=senior");
    expect(searchHref({ ...EMPTY_QUERY, keywords: "nurse", experience: "any" })).toBe("/jobs?q=nurse");
    expect(queryFromParams({ q: "nurse", level: "senior" })).toMatchObject({ experience: "senior" });
    expect(queryFromParams({ q: "nurse", level: "boss" })).not.toHaveProperty("experience");
    expect(describeSearch({ ...EMPTY_QUERY, keywords: "nurse", experience: "intern" }, "Germany")).toBe("nurse · Germany · Internship");
  });

  it("keeps a range of levels in the URL and the line (E24-6)", () => {
    const range = { ...EMPTY_QUERY, keywords: "nurse", experience: "senior" as const, experienceTo: "lead" as const };
    expect(searchHref(range)).toBe("/jobs?q=nurse&level=senior&levelTo=lead");
    expect(queryFromParams({ q: "nurse", level: "senior", levelTo: "lead" })).toMatchObject({ experience: "senior", experienceTo: "lead" });
    // "Up to" the same level, or without a level, is no range.
    expect(queryFromParams({ q: "nurse", level: "senior", levelTo: "senior" })).not.toHaveProperty("experienceTo");
    expect(queryFromParams({ q: "nurse", levelTo: "lead" })).not.toHaveProperty("experienceTo");
    expect(describeSearch(range, "Germany")).toMatch(/^nurse · Germany · Senior to Lead/);
    // Either way round.
    expect(experienceRangeAskedFor({ experience: "lead", experienceTo: "mid" })).toEqual(["mid", "senior", "lead"]);
    expect(experienceRangeAskedFor({ experience: "any", experienceTo: "lead" })).toBeNull();
  });

  it("reads the view from the URL (E14-7)", () => {
    expect(viewFromParams({ view: "saved" })).toBe("saved");
    expect(viewFromParams({ view: "dismissed" })).toBe("dismissed");
    expect(viewFromParams({ view: "other" })).toBe("search");
    expect(viewFromParams({})).toBe("search");
    expect(viewHref("saved")).toBe("/jobs?view=saved");
  });

  it("has no search without keywords", () => {
    expect(queryFromParams({})).toBeNull();
    expect(queryFromParams({ q: "  ", where: "Berlin" })).toBeNull();
  });

  it("falls back to defaults for values it doesn't know", () => {
    expect(queryFromParams({ q: ["designer", "other"], radius: "33", posted: "year", country: "Germany", remote: "yes" })).toEqual({
      ...EMPTY_QUERY,
      keywords: "designer",
    });
  });

  it("validates a search from the screen", () => {
    expect(searchQuerySchema.parse({ ...EMPTY_QUERY, keywords: " designer ", country: "DE" })).toMatchObject({ keywords: "designer", country: "de" });
    expect(searchQuerySchema.safeParse({ ...EMPTY_QUERY, radiusKm: 30 }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ ...EMPTY_QUERY, country: "deu" }).success).toBe(false);
  });
});

describe("Pays at least (E37-4, public issue 113)", () => {
  const de = { country: "de", payMin: 60000 };
  const eur = (min: number | null, max: number | null) => ({ salary: "", pay: { min, max, currency: "EUR", period: "year" as const } });

  it("keeps a posting whose range starts at the minimum or over it, and leaves out one that starts under", () => {
    expect(fitsPay(eur(60000, 75000), de)).toBe(true);
    expect(fitsPay(eur(65000, 65000), de)).toBe(true);
    expect(fitsPay(eur(55000, 70000), de)).toBe(false);
    expect(fitsPay(eur(40000, 50000), de)).toBe(false);
    // "From": only a lower end. "Up to": only an upper end, which is all there is to compare.
    expect(fitsPay(eur(60000, null), de)).toBe(true);
    expect(fitsPay(eur(59999, null), de)).toBe(false);
    expect(fitsPay(eur(null, 70000), de)).toBe(true);
    expect(fitsPay(eur(null, 50000), de)).toBe(false);
  });

  it("takes a range that reaches the minimum only at its upper end, when the search says so", () => {
    expect(fitsPay(eur(55000, 70000), { ...de, payReach: true })).toBe(true);
    expect(fitsPay(eur(40000, 50000), { ...de, payReach: true })).toBe(false);
  });

  it("keeps a posting without a salary, or leaves it out, as the search says", () => {
    expect(fitsPay({ salary: "" }, de)).toBe(true);
    expect(fitsPay({ salary: "Competitive" }, de)).toBe(true);
    expect(fitsPay({ salary: "" }, { ...de, payNeedsSalary: true })).toBe(false);
    expect(fitsPay({ salary: "Competitive", pay: null }, { ...de, payNeedsSalary: true })).toBe(false);
    // A salary written as text is read when it reads one way.
    expect(fitsPay({ salary: "EUR 40,000–50,000 a year" }, de)).toBe(false);
    expect(fitsPay({ salary: "€65k a year" }, { ...de, payNeedsSalary: true })).toBe(true);
  });

  it("never converts: another currency is kept, or left out, whatever the amount", () => {
    const usd = { salary: "", pay: { min: 30000, max: 40000, currency: "USD", period: "year" as const } };
    expect(fitsPay(usd, de)).toBe(true);
    expect(fitsPay(usd, { ...de, payNeedsCurrency: true })).toBe(false);
    expect(fitsPay({ ...usd, pay: { ...usd.pay, min: 300000, max: 400000 } }, { ...de, payNeedsCurrency: true })).toBe(false);
    // A currency that isn't said counts as the search's own.
    const unsaid = { salary: "", pay: { min: 70000, max: 70000, currency: "", period: "year" as const } };
    expect(fitsPay(unsaid, { ...de, payNeedsCurrency: true })).toBe(true);
    expect(fitsPay({ ...unsaid, pay: { ...unsaid.pay, min: 50000, max: 50000 } }, de)).toBe(false);
    // In a country whose currency isn't known here, any currency is compared.
    expect(fitsPay(usd, { country: "aq", payMin: 60000, payNeedsCurrency: true })).toBe(false);
  });

  it("asks nothing without an amount, whatever its options say", () => {
    expect(fitsPay(eur(1, 2), { country: "de" })).toBe(true);
    expect(fitsPay({ salary: "" }, { country: "de", payNeedsSalary: true })).toBe(true);
  });

  it("is in the search's chips, its line and its address", () => {
    const query = { ...EMPTY_QUERY, keywords: "designer", country: "de", payMin: 60000, payReach: true as const, payNeedsSalary: true as const, payNeedsCurrency: true as const };
    expect(payAskedLabel(query)).toBe("From EUR 60,000 a year");
    expect(payAskedLabel({ country: "aq", payMin: 60000 })).toBe("From 60,000 a year");
    expect(payAskedLabel({ country: "de" })).toBe("");
    expect(searchChips(query, "Germany")).toContain("From EUR 60,000 a year");
    expect(describeSearch(query, "Germany")).toBe("designer · Germany · From EUR 60,000 a year");
    expect(searchHref(query)).toBe("/jobs?q=designer&country=de&pay=60000&payTop=1&paySalary=1&payCurrency=1");
    expect(queryFromParams({ q: "designer", country: "de", pay: "60000", payTop: "1", paySalary: "1", payCurrency: "1" })).toEqual(query);
    // Only the amount, with both kept, as a search starts.
    const plain = { ...EMPTY_QUERY, keywords: "designer", country: "de", payMin: 60000 };
    expect(searchHref(plain)).toBe("/jobs?q=designer&country=de&pay=60000");
    expect(queryFromParams({ q: "designer", country: "de", pay: "60000" })).toEqual(plain);
    // Its options mean nothing without an amount, and an amount that isn't one is none.
    expect(queryFromParams({ q: "designer", country: "de", payTop: "1", paySalary: "1" })).toEqual({ ...EMPTY_QUERY, keywords: "designer", country: "de" });
    for (const pay of ["abc", "-5", "0", "1.5", "999999999999"]) expect(queryFromParams({ q: "designer", country: "de", pay })).not.toHaveProperty("payMin");
    expect(searchQuerySchema.safeParse({ ...plain, payMin: 0 }).success).toBe(false);
    expect(searchQuerySchema.safeParse(query).success).toBe(true);
  });
});

describe("the Salary filter in Positions (E37-5)", () => {
  const paid = (min: number | null, max: number | null, currency = "EUR") => ({ pay: { min, max, currency, period: "year" as const } });

  it("shows what reaches the amount at its lower end, and hides what's under", () => {
    expect(showsForSalary(paid(60000, 75000), 60000, "EUR")).toBe(true);
    expect(showsForSalary(paid(59000, 90000), 60000, "EUR")).toBe(false);
    expect(showsForSalary(paid(null, 70000), 60000, "EUR")).toBe(true);
    expect(showsForSalary(paid(null, 50000), 60000, "EUR")).toBe(false);
  });

  it("keeps showing a posting without a salary as numbers, and one in another currency: nothing is converted", () => {
    expect(showsForSalary({}, 60000, "EUR")).toBe(true);
    expect(showsForSalary({ pay: null }, 60000, "EUR")).toBe(true);
    expect(showsForSalary(paid(30000, 40000, "USD"), 60000, "EUR")).toBe(true);
    // A currency that isn't said, or no currency to compare in: the numbers as they are.
    expect(showsForSalary(paid(30000, 40000, ""), 60000, "EUR")).toBe(false);
    expect(showsForSalary(paid(30000, 40000, "USD"), 60000, "")).toBe(false);
  });

  it("is in the address with the fit estimate's filter, which is out of it when it's any (#530)", () => {
    expect(libraryFromParams({}).estimate).toBeNull();
    expect(libraryFromParams({ estimate: "70" }).estimate).toBe(70);
    for (const estimate of ["0", "101", "7.5", "abc", "-5"]) expect(libraryFromParams({ estimate }).estimate).toBeNull();
    expect(libraryHref({ ...DEFAULT_FILTERS, estimate: 70 })).toBe("/jobs?estimate=70");
    expect(libraryHref({ ...DEFAULT_FILTERS, covers: "half", estimate: 80, pay: 60000, payCurrency: "EUR" })).toBe("/jobs?covers=half&estimate=80&salary=60000&salaryIn=EUR");
  });

  it("is in the address with its currency, and out of it when it's any", () => {
    expect(libraryFromParams({})).toMatchObject({ pay: null, payCurrency: "" });
    expect(libraryFromParams({ salary: "60000", salaryIn: "eur" })).toMatchObject({ pay: 60000, payCurrency: "EUR" });
    expect(libraryFromParams({ salary: "60000" })).toMatchObject({ pay: 60000, payCurrency: "" });
    for (const salary of ["abc", "0", "-1", "1.5", "99999999999"]) expect(libraryFromParams({ salary, salaryIn: "EUR" })).toMatchObject({ pay: null, payCurrency: "" });
    expect(libraryFromParams({ salary: "60000", salaryIn: "euros" })).toMatchObject({ pay: 60000, payCurrency: "" });
    expect(libraryHref({ ...DEFAULT_FILTERS, pay: 60000, payCurrency: "EUR" })).toBe("/jobs?salary=60000&salaryIn=EUR");
    expect(libraryHref({ ...DEFAULT_FILTERS, covers: "half", pay: 80000 })).toBe("/jobs?covers=half&salary=80000");
    expect(libraryHref(DEFAULT_FILTERS)).toBe("/jobs");
    expect(SALARY_STEPS[0]).toBe(30000);
  });
});

describe("a search in a line", () => {
  it("names the radius only for a source that has one", () => {
    const query = { ...EMPTY_QUERY, keywords: "product designer", place: "Hamburg", country: "de", remoteOnly: true, postedWithin: "week" as const };
    expect(describeSearch(query, "Germany")).toBe("product designer · Hamburg, 25 km · Remote only · Past week");
    expect(describeSearch(query, "Germany", "ADZUNA")).toBe("product designer · Hamburg, 25 km · Remote only · Past week");
    expect(describeSearch(query, "Germany", "FREEHIRE")).toBe("product designer · Hamburg · Remote only · Past week");
    expect(describeSearch({ ...query, place: "" }, "Germany", "FREEHIRE")).toBe("product designer · Germany · Remote only · Past week");
  });
});

describe("postings", () => {
  const posting = {
    source: "JSEARCH" as const,
    externalId: "abc",
    title: "UX Researcher",
    company: "Northwind Studio",
    place: "Berlin",
    remote: true,
    salary: "EUR 60,000 a year",
    postedAt: null,
    url: "https://jobs.example/1",
    via: "Indeed",
    description: "  We're looking for a researcher.  ",
    complete: true,
  };

  it("lays a posting out as New application gets it", () => {
    expect(postingText(posting)).toBe("Northwind Studio: UX Researcher\n\nBerlin · Remote · EUR 60,000 a year\n\nWe're looking for a researcher.");
    expect(postingText({ ...posting, company: "", place: "", remote: false, salary: "" })).toBe("UX Researcher\n\nWe're looking for a researcher.");
  });

  it("keys postings by source and id", () => {
    expect(postingKey(posting)).toBe("JSEARCH:abc");
  });

  it("checks postings sent back from the screen", () => {
    expect(foundPostingSchema.parse(posting)).toEqual(posting);
    expect(foundPostingSchema.parse({ ...posting, url: "" }).url).toBe("");
    // A stored id from a source that's no longer listed still reads back (#269); one that isn't an id doesn't.
    expect(foundPostingSchema.safeParse({ ...posting, source: "MONSTER" }).success).toBe(true);
    expect(foundPostingSchema.safeParse({ ...posting, source: "monster board" }).success).toBe(false);
    expect(foundPostingSchema.safeParse({ ...posting, url: "javascript:alert(1)" }).success).toBe(false);
  });

  it("picks the role to search for first", () => {
    const role = (name: string, span: Partial<{ current: boolean; startYear: number; endYear: number; endMonth: number }>) => ({
      role: name,
      current: false,
      startYear: null,
      startMonth: null,
      endYear: null,
      endMonth: null,
      ...span,
    });
    expect(latestRole([role("Designer", { startYear: 2018, endYear: 2021 }), role("Lead Designer", { current: true, startYear: 2021 })])).toBe("Lead Designer");
    expect(latestRole([role("Junior", { endYear: 2019, endMonth: 3 }), role("Senior", { endYear: 2019, endMonth: 9 }), role(" ", { current: true })])).toBe("Senior");
    expect(latestRole([role("Older", { startYear: 2010 }), role("Newer", { startYear: 2015 })])).toBe("Newer");
    expect(latestRole([])).toBe("");
  });

  it("starts the first search from the profile", () => {
    expect(defaultSearch({ role: " Product Designer ", city: "Hamburg", country: "Deutschland" })).toEqual({
      ...EMPTY_QUERY,
      keywords: "Product Designer",
      place: "Hamburg",
      country: "de",
    });
    expect(defaultSearch({ role: "", city: "", country: "" })).toEqual(EMPTY_QUERY);
  });

  it("says how long ago a posting went up", () => {
    const now = new Date("2026-10-03T12:00:00Z");
    expect(postedAgo(null, now)).toBe("");
    expect(postedAgo("2026-10-03T01:00:00Z", now)).toBe("Today");
    expect(postedAgo("2026-10-04T01:00:00Z", now)).toBe("Today");
    expect(postedAgo("2026-10-02T23:00:00Z", now)).toBe("Yesterday");
    expect(postedAgo("2026-09-28T00:00:00Z", now)).toBe("5 days ago");
    expect(postedAgo("2026-09-24T00:00:00Z", now)).toBe("1 week ago");
    expect(postedAgo("2026-09-10T00:00:00Z", now)).toBe("3 weeks ago");
    expect(postedAgo("2026-08-01T00:00:00Z", now)).toBe("1 Aug");
    expect(postedAgo("2025-08-01T00:00:00Z", now)).toBe("1 Aug 2025");
  });

  it("reduces links to what identifies the page", () => {
    expect(linkKey("https://www.linkedin.com/jobs/view/123/?trackingId=abc&refId=x&utm_source=google")).toBe("linkedin.com/jobs/view/123");
    expect(linkKey("https://de.indeed.com/viewjob?from=serp&jk=abc123")).toBe("de.indeed.com/viewjob?jk=abc123");
    expect(linkKey("https://jobs.example/a?b=2&a=1#apply")).toBe("jobs.example/a?a=1&b=2");
    expect(linkKey("not a link")).toBe("");
  });

  it("keeps only web links", () => {
    expect(safeLink(" https://jobs.example/a?b=1 ")).toBe("https://jobs.example/a?b=1");
    expect(safeLink("http://jobs.example")).toBe("http://jobs.example/");
    expect(safeLink("javascript:alert(1)")).toBe("");
    expect(safeLink("not a link")).toBe("");
    expect(safeLink(null)).toBe("");
  });
});

describe("countries", () => {
  it("names countries in English", () => {
    expect(countryName("de")).toBe("Germany");
    expect(countryName("GB")).toBe("United Kingdom");
    expect(countryName("")).toBe("");
    expect(COUNTRIES.find((country) => country.code === "at")?.name).toBe("Austria");
    expect(COUNTRIES[0].name.localeCompare(COUNTRIES[1].name)).toBeLessThan(0);
  });

  it.each([
    ["Germany", "de"],
    ["Deutschland", "de"],
    ["  österreich ", "at"],
    ["DE", "de"],
    ["USA", "us"],
    ["United States", "us"],
    ["UK", "gb"],
    ["The Netherlands", "nl"],
    ["Schweiz", "ch"],
    ["Atlantis", ""],
    ["", ""],
  ])("matches %j to %j", (text, code) => {
    expect(countryCodeFor(text)).toBe(code);
  });
});

describe("errors", () => {
  it("words each problem for the screen", () => {
    expect(jobSearchError("no-key", "ADZUNA").message).toBe("Add your Adzuna app ID and key in Settings → Job search first.");
    expect(jobSearchError("no-key", "JSEARCH").message).toBe("Add your JSearch key in Settings → Job search first.");
    expect(jobSearchError("quota", "JSEARCH").message).toBe("You've used up your JSearch searches for this month. Try again then, or move to a bigger plan.");
    expect(jobSearchError("quota", "ARBEITSAGENTUR").message).toBe("Bundesagentur für Arbeit is limiting searches right now. Wait a minute and try again.");
    expect(jobSearchError("country", "ADZUNA", { country: "jp" }).message).toBe(
      "Adzuna doesn't list jobs in Japan. Choose another country, or another source in Settings → Job search.",
    );
    expect(jobSearchError("changed", "ARBEITSAGENTUR").message).toMatch(/^The Arbeitsagentur's job search has changed/);
    expect(jobSearchError("key", "JSEARCH", { detail: "HTTP 401" }).detail).toBe("JSEARCH: HTTP 401");
  });
});

describe("cache", () => {
  it("keeps answers for half an hour", () => {
    clearJobSearchCache();
    remember("a", { page: 1 }, 1000);
    expect(cached("a", 1000 + CACHE_TTL_MS - 1)).toEqual({ page: 1 });
    expect(cached("a", 1000 + CACHE_TTL_MS)).toBeUndefined();
    expect(cached("a", 1000)).toBeUndefined();
  });

  it("drops the oldest answers past 200", () => {
    clearJobSearchCache();
    for (let index = 0; index < 201; index++) remember(`k${index}`, index, 0);
    expect(cached("k0", 1)).toBeUndefined();
    expect(cached("k1", 1)).toBe(1);
    expect(cached("k200", 1)).toBe(200);
  });
});

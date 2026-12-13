import { z } from "zod";

// A posting's salary as numbers (E37-3, public issue 113), next to the text
// a portal writes: the lower and upper end of what's offered, a year, with
// its currency. A search can then ask for a minimum, and Positions can
// filter by one, without reading amounts out of text each time.
//
// Amounts are brought to a year only when the period is known: nothing is
// guessed, and nothing is converted between currencies. A salary that can't
// be read without doubt stays text, and counts as having no numbers.

/** What an amount is paid for, as portals say it. */
const PAY_PERIODS = ["year", "month", "week", "day", "hour"] as const;
export type PayPeriod = (typeof PAY_PERIODS)[number];

/** How many of each a year of full-time work has: 52 weeks of 5 days of 8 hours. */
const PER_YEAR: Record<PayPeriod, number> = { year: 1, month: 12, week: 52, day: 260, hour: 2080 };

/** The most an amount a year can be: past this it's a mistake, or a currency the column can't hold. */
const MOST = 2_000_000_000;

export const paySchema = z.object({
  /** The lower end, a year; null when only an upper end is given. */
  min: z.number().int().positive().max(MOST).nullable(),
  /** The upper end, a year; the same as `min` for one amount, null for "from". */
  max: z.number().int().positive().max(MOST).nullable(),
  /** The currency's code, "EUR"; empty when the portal doesn't say. */
  currency: z.string().regex(/^([A-Z]{3})?$/),
  /** What the amounts were given for, before they were brought to a year. */
  period: z.enum(PAY_PERIODS),
});
export type Pay = z.infer<typeof paySchema>;

const PERIOD_WORDS: Record<PayPeriod, RegExp> = {
  year: /\b(year|yearly|annual|annually|annum|yr|jahr|jährlich|jaar|año)\b|\bp\.\s?a\.|\bpar an\b|per-year|\/\s?y(ea)?r?\b/,
  month: /\b(month|monthly|monat|monatlich|maand|mois|mes)\b|per-month|\/\s?mo(nth)?\b/,
  week: /\b(week|weekly|wk|woche|wöchentlich)\b|per-week|\/\s?w(ee)?k\b/,
  day: /\b(day|daily|tag|täglich|dag|jour)\b|per-day|\/\s?day\b/,
  hour: /\b(hour|hourly|hr|stunde|stündlich|uur|heure)\b|per-hour|\/\s?h(ou)?r?\b/,
};

/**
 * The period a word or a text names: "a year", "YEAR", "per-hour-wage", "monthly", "pro Jahr", "/hr".
 * Null when it names none, or more than one ("$50 an hour, about $100k a year").
 */
export function periodOf(word: string | null | undefined): PayPeriod | null {
  const text = (word ?? "").toLowerCase();
  const named = PAY_PERIODS.filter((period) => PERIOD_WORDS[period].test(text));
  return named.length === 1 ? named[0] : null;
}

/** The dollars that say which one they are; "$" alone is the US dollar, as job boards write it. */
const NAMED_DOLLARS = ["CAD", "AUD", "NZD", "SGD"];

/** Signs and names that mean one currency. */
const CURRENCIES: [RegExp, string][] = [
  [/€|\beur(os?)?\b/i, "EUR"],
  [/£|\bgbp\b/i, "GBP"],
  [/\bchf\b|\bsfr\b/i, "CHF"],
  [/\bca\$|\bc\$|\bcad\b/i, "CAD"],
  [/\bau\$|\ba\$|\baud\b/i, "AUD"],
  [/\bnz\$|\bnzd\b/i, "NZD"],
  [/\bs\$|\bsgd\b/i, "SGD"],
  [/zł|\bpln\b/i, "PLN"],
  [/\bsek\b/i, "SEK"],
  [/\bnok\b/i, "NOK"],
  [/\bdkk\b/i, "DKK"],
  [/\bczk\b|kč/i, "CZK"],
  [/₹|\binr\b/i, "INR"],
  // "¥" is the yen and the yuan alike, so only the code counts.
  [/\bjpy\b/i, "JPY"],
  [/\baed\b/i, "AED"],
  [/\$|\busd\b/i, "USD"],
];

/** A currency's code from how it's written: "EUR", "eur", "€", "CA$". Empty when it isn't one this knows without doubt. */
export function currencyOf(written: string | null | undefined): string {
  const text = (written ?? "").trim();
  if (!text) return "";
  if (/^[A-Za-z]{3}$/.test(text)) return text.toUpperCase();
  const found = new Set(CURRENCIES.filter(([pattern]) => pattern.test(text)).map(([, code]) => code));
  // "$" is in "CA$" too: the dollar that names itself is the one meant, unless "USD" is written out as well.
  if (found.has("USD") && NAMED_DOLLARS.some((code) => found.has(code)) && !/\busd\b|\bus\$/i.test(text)) found.delete("USD");
  return found.size === 1 ? [...found][0] : "";
}

/**
 * A salary as numbers, a year: the amounts as given, for `period`, in
 * `currency`. Null when there's no amount, no known period, or an amount
 * that can't be right.
 */
export function payFrom({ min, max, currency, period }: { min: number | null; max: number | null; currency: string; period: PayPeriod | null }): Pay | null {
  if (period === null) return null;
  const amounts = [min, max].map((amount) => (amount !== null && Number.isFinite(amount) && amount > 0 ? Math.round(amount * PER_YEAR[period]) : null));
  if (amounts.every((amount) => amount === null) || amounts.some((amount) => amount !== null && amount > MOST)) return null;
  // A range given backwards is still a range.
  const [low, high] = amounts[0] !== null && amounts[1] !== null && amounts[0] > amounts[1] ? [amounts[1], amounts[0]] : amounts;
  return { min: low, max: high, currency: currencyOf(currency), period };
}

/** "60,000", "60.000", "60 000", "60k", "62.5k", "25.50", "1.500,00": the number, or null when it isn't one. */
function amountOf(written: string): number | null {
  const thousands = /k$/i.test(written);
  const digits = written.replace(/k$/i, "").replace(/[\s  ']/g, "");
  let value: number;
  // "1.500,00" and "1,500.00": the last two digits are cents.
  if (/^\d{1,3}([.,]\d{3})+[.,]\d{2}$/.test(digits)) value = Number(digits.slice(0, -3).replace(/[.,]/g, ""));
  else if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) value = Number(digits.replace(/[.,]/g, ""));
  else if (/^\d+$/.test(digits)) value = Number(digits);
  else if (/^\d+[.,]\d{1,2}$/.test(digits)) value = Number(digits.replace(",", "."));
  else return null;
  return Number.isFinite(value) ? (thousands ? value * 1000 : value) : null;
}

/** An amount in a text: grouped thousands with their cents, a number with "k", or a plain number. */
const AMOUNT = /\d{1,3}(?:[.,\s  ']\d{3})+(?:[.,]\d{2})?(?!\d)|\d+(?:[.,]\d{1,2})?\s?k\b|\d+(?:[.,]\d{1,2})?/gi;

/** A range whose upper end is this many times its lower isn't a range: one of the numbers is something else, such as a year. */
const WIDEST_RANGE = 5;

/**
 * A salary written as text, read for its amounts when there's no doubt:
 * one amount or a range of two, one period that's said, and no percentage.
 * "EUR 60,000–75,000 a year", "$45/hr", "£55k - £65k per annum".
 * Anything else ("competitive", "60,000", "40–60k a year plus 10% bonus")
 * is null, and stays text.
 */
export function payFromText(text: string | null | undefined): Pay | null {
  const written = (text ?? "").trim();
  if (!written || written.length > 200) return null;
  const period = periodOf(written);
  if (period === null) return null;
  // A percentage isn't an amount, and makes the rest uncertain: a bonus, a raise, part-time.
  if (/%/.test(written)) return null;
  const amounts = (written.match(AMOUNT) ?? []).map((found) => amountOf(found.trim()));
  if (amounts.length === 0 || amounts.length > 2 || amounts.some((amount) => amount === null)) return null;
  const second = amounts[1] ?? undefined;
  let first = amounts[0]!;
  // "40–60k": the "k" is for both ends.
  if (second !== undefined && first < 1000 && second >= 1000 && /\d\s?k\b/i.test(written) && first * 1000 <= second) first *= 1000;
  if (second !== undefined && (first <= 0 || second <= 0 || Math.max(first, second) > Math.min(first, second) * WIDEST_RANGE)) return null;
  const from = /\b(from|ab|starting at|at least|vanaf)\b/i.test(written);
  const upTo = /\b(up to|bis zu|tot)\b/i.test(written);
  const [min, max] = second !== undefined ? [first, second] : upTo ? [null, first] : from ? [first, null] : [first, first];
  return payFrom({ min, max, currency: currencyOf(written), period });
}

/** "EUR 60,000–75,000 a year" for a salary's numbers, as a filter or a hint shows them. */
export function payLabel(pay: Pay): string {
  const amount = (value: number) => value.toLocaleString("en-US");
  const range = pay.min !== null && pay.max !== null ? (pay.min === pay.max ? amount(pay.min) : `${amount(pay.min)}–${amount(pay.max)}`) : pay.min !== null ? `from ${amount(pay.min)}` : `up to ${amount(pay.max!)}`;
  return [pay.currency, range, "a year"].filter(Boolean).join(" ");
}

/** A posting's salary columns, from what a source found: nulls and empty text for a salary without numbers. */
export function payColumns(pay: Pay | null | undefined): { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string; salaryPeriod: string } {
  return pay ? { salaryMin: pay.min, salaryMax: pay.max, salaryCurrency: pay.currency, salaryPeriod: pay.period } : { salaryMin: null, salaryMax: null, salaryCurrency: "", salaryPeriod: "" };
}

/** A stored posting's salary as numbers, or null when it has none that read. */
export function payOfColumns(row: { salaryMin: number | null; salaryMax: number | null; salaryCurrency: string; salaryPeriod: string }): Pay | null {
  const pay = paySchema.safeParse({ min: row.salaryMin, max: row.salaryMax, currency: row.salaryCurrency, period: row.salaryPeriod });
  return pay.success && (pay.data.min !== null || pay.data.max !== null) ? pay.data : null;
}


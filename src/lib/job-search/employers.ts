// Employers the user never wants to see (#236): consultancies, a former
// employer, a staffing agency. One list, in Settings → Job search. A posting
// whose company is on it is left out of every search, so the job agent and
// the connector never score it, and is hidden in Positions when it's
// already there. Adapted from raduvlad92's fork, which matched the same way.
//
// Only the company a posting names is matched, by whole words: "Deloitte"
// matches "Deloitte Consulting GmbH", "EY" doesn't match "Honeywell", and
// "Bain" doesn't match "Bainbridge". There's no table of other names an
// employer goes by: the list takes each one ("PwC", "PricewaterhouseCoopers").

/** The most names the list holds, and the longest one. */
export const EMPLOYERS_MOST = 100;
const NAME_MOST = 100;

/** A name as its words, the way they're compared: lower case, without accents or punctuation, "&" as "and". */
function wordsOf(name: string): string[] {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** The list as typed in Settings, one name a line: trimmed, each once (however it's written), at most EMPLOYERS_MOST. */
export function employersFromText(text: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const line of text.split("\n")) {
    const name = line.trim().replace(/\s+/g, " ").slice(0, NAME_MOST);
    const key = wordsOf(name).join(" ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length === EMPLOYERS_MOST) break;
  }
  return names;
}

/** The name on the list that a posting's company matches, as the user wrote it; null when none does. */
export function excludedEmployer(company: string | null | undefined, list: readonly string[]): string | null {
  const words = wordsOf(company ?? "");
  if (words.length === 0) return null;
  for (const name of list) {
    const wanted = wordsOf(name);
    if (wanted.length === 0 || wanted.length > words.length) continue;
    // The name's words, in a row, anywhere in the company's.
    for (let start = 0; start + wanted.length <= words.length; start++) {
      if (wanted.every((word, index) => words[start + index] === word)) return name;
    }
  }
  return null;
}

/** "3 left out by your employer list", for a line or a message; empty for none. */
export const leftOutLine = (count: number): string => (count > 0 ? `${count} left out by your employer list` : "");

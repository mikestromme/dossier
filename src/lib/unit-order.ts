// Moving an entry within its section on a tailored resume (E36-6). A resume
// draws its entries in the order of its units, so a move reorders those; the
// units of one section needn't sit next to each other, as paid and
// volunteering roles don't.

/**
 * `units` with one of them moved before another unit of its section, or to
 * the end of that section when `before` is null. `followed` is the unit of
 * its section that came after it, which is where Undo puts it back. Null
 * when it's there already, or when either unit isn't in the section.
 */
export function unitMoved<T extends { id: string }>(units: readonly T[], unitId: string, before: string | null, inSection: (unit: T) => boolean): { units: T[]; followed: string | null } | null {
  const from = units.findIndex((unit) => unit.id === unitId);
  if (from < 0 || !inSection(units[from])) return null;
  if (before !== null && !units.some((unit) => unit.id === before && inSection(unit))) return null;
  const followed = units.slice(from + 1).find(inSection)?.id ?? null;
  if (before === unitId || before === followed) return null;
  const next = [...units];
  const [unit] = next.splice(from, 1);
  const to = before === null ? next.findLastIndex(inSection) + 1 : next.findIndex((entry) => entry.id === before);
  next.splice(to, 0, unit);
  return { units: next, followed };
}

/** `units` with a new one after the last unit of its section, or at the end when it's the section's first (E36-7). */
export function unitAdded<T extends { id: string }>(units: readonly T[], unit: T, inSection: (unit: T) => boolean): T[] {
  const last = units.findLastIndex(inSection);
  return last < 0 ? [...units, unit] : [...units.slice(0, last + 1), unit, ...units.slice(last + 1)];
}

/** The units of each section, in the order they're drawn, by unit id: who an entry can change places with. */
export function unitsBySection<T extends { id: string }>(units: readonly T[], sectionOf: (unitId: string) => string | null): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  for (const unit of units) {
    const section = sectionOf(unit.id);
    if (section === null) continue;
    sections.set(section, [...(sections.get(section) ?? []), unit.id]);
  }
  return sections;
}

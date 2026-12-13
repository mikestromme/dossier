// How many projects, and how many items of each section the user made, stay on a
// tailored resume (E36-13, plan R2): the most relevant to the posting, up to
// these, and the rest go to "Left out". A profile sets its own; 0 keeps them all.

export type TailoringCaps = { projects: number; items: number };

export const DEFAULT_TAILORING_CAPS: TailoringCaps = { projects: 3, items: 5 };

/** The most a cap can be: past this, "All" says it better. */
export const TAILORING_CAP_MAX = 20;

/** What Base resume offers for each; 0 is All. */
export const TAILORING_CAP_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 0] as const;

/** "3", or "All". */
export const capLabel = (cap: number) => (cap === 0 ? "All" : String(cap));

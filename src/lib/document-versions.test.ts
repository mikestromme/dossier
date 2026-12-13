import { describe, expect, it, vi } from "vitest";

import { copyAt, readVersionState } from "./document-versions";

vi.mock("server-only", () => ({}));

const none = { own: false, edited: [], added: [] };
const copy = (role: string, edited: string[] = []) => ({ own: true, profile: { experience: [{ id: "e1", role }] }, edited, added: [] });
/** Versions in the order they were made: a plain one says nothing of the copy. */
const versions = (...states: (object | null)[]) => states.map((state, index) => ({ id: `v${index + 1}`, state }));

describe("the copy of the profile a version had (E36-9)", () => {
  // Written, a title line edited, the text edited, the title line edited again, the text edited.
  const history = versions(null, { copy: copy("Lead", ["experience:e1"]), copyBefore: none }, { trimmed: null }, { copy: copy("Head", ["experience:e1"]), copyBefore: copy("Lead", ["experience:e1"]) }, { trimmed: null });

  it("is what the nearest earlier version that kept one says it was after its change", () => {
    expect(copyAt(history, "v2")).toEqual(copy("Lead", ["experience:e1"]));
    expect(copyAt(history, "v3")).toEqual(copy("Lead", ["experience:e1"]));
    expect(copyAt(history, "v4")).toEqual(copy("Head", ["experience:e1"]));
    expect(copyAt(history, "v5")).toEqual(copy("Head", ["experience:e1"]));
  });

  it("is, for a version from before any such change, what the first later one says it was before", () => {
    expect(copyAt(history, "v1")).toEqual(none);
  });

  it("still reads when the versions that kept it were dropped for being old", () => {
    // Only the newest are kept: the first title-line edit is gone, the text edit after it isn't.
    const kept = history.slice(2);
    expect(copyAt(kept, "v3")).toEqual(copy("Lead", ["experience:e1"]));
    expect(copyAt(kept, "v5")).toEqual(copy("Head", ["experience:e1"]));
    // And when every such version is gone, the copy is what it is now: nothing changed it since.
    expect(copyAt(history.slice(4), "v5")).toBeUndefined();
  });

  it("is left as it is for versions from before 1.16, and for a version that isn't there", () => {
    expect(copyAt(versions(null, null), "v1")).toBeUndefined();
    expect(copyAt(history, "gone")).toBeUndefined();
  });
});

describe("a version's state", () => {
  it("is null on a version from before 1.16, and on one that doesn't read", () => {
    expect(readVersionState(null)).toBeNull();
    expect(readVersionState(undefined)).toBeNull();
    expect(readVersionState("nonsense")).toBeNull();
    expect(readVersionState({ copy: "nonsense" })).toBeNull();
  });

  it("tells none left out from not saying", () => {
    expect(readVersionState({ trimmed: null })).toEqual({ trimmed: null });
    expect(readVersionState({})).toEqual({});
    expect(readVersionState({ skillsOf: { "experience:e1": ["s1"] } })?.skillsOf).toEqual({ "experience:e1": ["s1"] });
  });
});

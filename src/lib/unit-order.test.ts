import { describe, expect, it } from "vitest";

import { unitMoved, unitsBySection } from "./unit-order";

const units = ["summary", "experience:a", "experience:v", "experience:b", "experience:c", "project:p", "skills"].map((id) => ({ id }));
// Paid roles, with a volunteering role between them in the profile's order.
const paid = (unit: { id: string }) => unit.id.startsWith("experience:") && unit.id !== "experience:v";
const ids = (moved: ReturnType<typeof unitMoved<{ id: string }>>) => moved?.units.map((unit) => unit.id);

describe("moving an entry within its section (E36-6)", () => {
  it("puts it before another entry of the section, and leaves every other part where it was", () => {
    const moved = unitMoved(units, "experience:c", "experience:a", paid);
    expect(ids(moved)).toEqual(["summary", "experience:c", "experience:a", "experience:v", "experience:b", "project:p", "skills"]);
    expect(moved?.followed).toBeNull();
  });

  it("puts it at the end of its section, past entries of another section in between", () => {
    const moved = unitMoved(units, "experience:a", null, paid);
    expect(ids(moved)).toEqual(["summary", "experience:v", "experience:b", "experience:c", "experience:a", "project:p", "skills"]);
    // Where Undo puts it back: before the entry that followed it.
    expect(moved?.followed).toBe("experience:b");
    expect(ids(unitMoved(moved!.units, "experience:a", moved!.followed, paid))).toEqual(["summary", "experience:v", "experience:a", "experience:b", "experience:c", "project:p", "skills"]);
  });

  it("moves down one by going before the entry after the next", () => {
    expect(ids(unitMoved(units, "experience:a", "experience:c", paid))).toEqual(["summary", "experience:v", "experience:b", "experience:a", "experience:c", "project:p", "skills"]);
  });

  it("has nothing to do when it's there already", () => {
    expect(unitMoved(units, "experience:a", "experience:b", paid)).toBeNull();
    expect(unitMoved(units, "experience:a", "experience:a", paid)).toBeNull();
    expect(unitMoved(units, "experience:c", null, paid)).toBeNull();
  });

  it("never leaves its section, and refuses a part that isn't there", () => {
    expect(unitMoved(units, "experience:a", "project:p", paid)).toBeNull();
    expect(unitMoved(units, "experience:a", "experience:v", paid)).toBeNull();
    expect(unitMoved(units, "experience:v", "experience:a", paid)).toBeNull();
    expect(unitMoved(units, "experience:gone", null, paid)).toBeNull();
  });
});

it("lists each section's units in the order they're drawn", () => {
  const sectionOf = (id: string) => (id === "experience:v" ? "volunteering" : id.includes(":") ? id.slice(0, id.indexOf(":")) : id === "summary" ? null : id);
  expect([...unitsBySection(units, sectionOf)]).toEqual([
    ["experience", ["experience:a", "experience:b", "experience:c"]],
    ["volunteering", ["experience:v"]],
    ["project", ["project:p"]],
    ["skills", ["skills"]],
  ]);
});

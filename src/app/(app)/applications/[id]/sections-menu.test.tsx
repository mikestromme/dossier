import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_SECTION_LAYOUT, type SectionLayout } from "@/lib/resume-sections";

import { SectionsMenu } from "./sections-menu";

function open(props: Partial<ComponentProps<typeof SectionsMenu>> = {}) {
  const onChange = vi.fn<(next: SectionLayout) => void>();
  render(
    <SectionsMenu
      sections={DEFAULT_SECTION_LAYOUT}
      present={["summary", "experience", "skills"]}
      base={["summary", "experience", "skills"]}
      nameOf={(key) => key}
      isSidebar={() => false}
      sidebar={false}
      own={false}
      ownCopy={null}
      canUpdate={false}
      onUpdate={() => {}}
      onChange={onChange}
      onAdd={() => {}}
      {...props}
    />,
  );
  return onChange;
}

describe("the Sections menu's “Show each entry's skills” (E36-3)", () => {
  it("starts from Settings and becomes this resume's own choice when it's used", async () => {
    const onChange = open({ entrySkills: true });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    const box = screen.getByRole("checkbox", { name: /^Show each entry's skills/ });
    expect(box).toBeChecked();
    await userEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SECTION_LAYOUT, entrySkills: false });
  });

  it("is off where Settings turned the line off, and can be turned on here", async () => {
    const onChange = open({ entrySkills: false });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    const box = screen.getByRole("checkbox", { name: /^Show each entry's skills/ });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SECTION_LAYOUT, entrySkills: true });
  });

  it("shows the resume's own choice over Settings", async () => {
    open({ entrySkills: true, sections: { ...DEFAULT_SECTION_LAYOUT, entrySkills: false } });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.getByRole("checkbox", { name: /^Show each entry's skills/ })).not.toBeChecked();
  });
});

describe("a resume drawn from its own copy of the profile (#299, E36-4)", () => {
  it("says why changes to the profile don't reach it", async () => {
    const { unmount } = render(<SectionsMenu sections={DEFAULT_SECTION_LAYOUT} present={["summary"]} base={["summary"]} nameOf={(key) => key} isSidebar={() => false} sidebar={false} own={false} ownCopy="edited" canUpdate onUpdate={() => {}} onChange={() => {}} onAdd={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.getByText(/^You changed this resume by hand, so changes to your profile don't reach it\./)).toBeInTheDocument();
    expect(screen.getByText(/what you changed here by hand stays as it is\.$/)).toBeInTheDocument();
    unmount();

    open({ ownCopy: "sent" });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.getByText(/^This resume was sent, so changes to your profile don't reach it\./)).toBeInTheDocument();
  });

  it("says nothing of the kind on a draft that follows its profile", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.queryByText(/don't reach it/)).not.toBeInTheDocument();
  });
});

describe("Update from profile, with parts edited by hand (E36-10)", () => {
  const editedParts = [
    { part: "header", name: "Name and contact details", here: "Jane A. Doe · Utrecht", inProfile: "Janet Doe · Rotterdam" },
    { part: "experience:e1", name: "Northwind role", here: "Lead Designer, Northwind", inProfile: "Head of Design, Northwind Logistics" },
  ];

  it("asks about each, with this resume's version next to the profile's, and keeps this resume's unless told otherwise", async () => {
    const onUpdate = vi.fn();
    open({ ownCopy: "edited", canUpdate: true, editedParts, onUpdate });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.getByText("You changed these parts here, and your profile has them differently. Which one does this resume keep?")).toBeInTheDocument();
    const role = within(screen.getByRole("group", { name: "Northwind role" }));
    expect(role.getByRole("radio", { name: /This resume's.*Lead Designer, Northwind/ })).toBeChecked();
    expect(role.getByRole("radio", { name: /Your profile's.*Head of Design, Northwind Logistics/ })).not.toBeChecked();

    await userEvent.click(role.getByRole("radio", { name: /Your profile's/ }));
    await userEvent.click(screen.getByRole("button", { name: "Update from profile" }));
    expect(onUpdate).toHaveBeenLastCalledWith(["experience:e1"]);

    // Back to this resume's for the role, and the profile's for the header.
    await userEvent.click(role.getByRole("radio", { name: /This resume's/ }));
    await userEvent.click(within(screen.getByRole("group", { name: "Name and contact details" })).getByRole("radio", { name: /Your profile's/ }));
    await userEvent.click(screen.getByRole("button", { name: "Update from profile" }));
    expect(onUpdate).toHaveBeenLastCalledWith(["header"]);
  });

  it("asks nothing when no part edited here differs, and updates as it always did", async () => {
    const onUpdate = vi.fn();
    open({ ownCopy: "sent", canUpdate: true, onUpdate });
    await userEvent.click(screen.getByRole("button", { name: /^Sections/ }));
    expect(screen.queryByRole("radio", { name: /This resume's/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Update from profile" }));
    expect(onUpdate).toHaveBeenLastCalledWith([]);
  });
});

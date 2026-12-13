import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProfilePhoto } from "@/lib/photo";
import type { Basics } from "@/lib/profile";

import { saveBasics } from "./actions";
import { BasicsSection } from "./basics-section";

vi.mock("./actions", () => ({ saveBasics: vi.fn(async () => ({ ok: true, data: null })) }));
vi.mock("@/components/toast", () => ({ toast: vi.fn() }));

const empty: Basics = {
  name: "", headline: "", email: "", phone: "", dob: "",
  address: "", city: "", country: "", summary: "", showAge: false, links: [],
};

function Harness({ initial = empty }: { initial?: Basics }) {
  const [basics, setBasics] = useState(initial);
  const [photo, setPhoto] = useState<ProfilePhoto | null>(null);
  return <BasicsSection basics={basics} onChange={setBasics} photo={photo} onPhotoChange={setPhoto} />;
}

describe("BasicsSection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(saveBasics).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("has every Basics field, labelled, with the optional ones marked (#216)", () => {
    render(<Harness />);
    for (const label of [
      "Full name", "Email", "Phone (optional)", "Date of birth (optional)",
      "Street address (optional)", "City", "Country",
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Date of birth (optional)")).toHaveAttribute("type", "date");
    // Website and LinkedIn are links now (E36-1), in a group of their own.
    expect(screen.getByRole("group", { name: "Links (optional)" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Website|LinkedIn/)).toBeNull();
  });

  describe("links (E36-1)", () => {
    const two = { ...empty, links: [{ label: "LinkedIn", url: "linkedin.com/in/janedoe-example" }, { label: "Code", url: "github.com/janedoe-example" }] };

    it("lists each link with what it's called and its address", () => {
      render(<Harness initial={two} />);
      expect(screen.getByLabelText("Link 1: what it's called")).toHaveValue("LinkedIn");
      expect(screen.getByLabelText("Link 1: address")).toHaveValue("linkedin.com/in/janedoe-example");
      expect(screen.getByLabelText("Link 2: what it's called")).toHaveValue("Code");
      expect(screen.getByRole("button", { name: "Move link 1 up" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Move link 2 down" })).toBeDisabled();
    });

    it("adds a link, names it after its site once the address is typed, and saves", async () => {
      render(<Harness />);
      fireEvent.click(screen.getByRole("button", { name: "Add a link" }));
      const address = screen.getByLabelText("Link 1: address");
      fireEvent.change(address, { target: { value: "github.com/janedoe-example" } });
      await act(async () => fireEvent.blur(address));
      expect(screen.getByLabelText("Link 1: what it's called")).toHaveValue("GitHub");
      await act(async () => vi.advanceTimersByTimeAsync(500));
      expect(saveBasics).toHaveBeenLastCalledWith({ profileId: "", ...empty, links: [{ label: "GitHub", url: "github.com/janedoe-example" }] });
    });

    it("keeps the label you gave it", async () => {
      render(<Harness initial={two} />);
      const address = screen.getByLabelText("Link 2: address");
      fireEvent.change(address, { target: { value: "gitlab.com/janedoe-example" } });
      await act(async () => fireEvent.blur(address));
      expect(screen.getByLabelText("Link 2: what it's called")).toHaveValue("Code");
    });

    it("moves and removes links", async () => {
      render(<Harness initial={two} />);
      fireEvent.click(screen.getByRole("button", { name: "Move link 2 up" }));
      expect(screen.getByLabelText("Link 1: what it's called")).toHaveValue("Code");
      fireEvent.click(screen.getByRole("button", { name: "Remove link 1" }));
      expect(screen.getByLabelText("Link 1: what it's called")).toHaveValue("LinkedIn");
      expect(screen.queryByLabelText("Link 2: address")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(500));
      expect(saveBasics).toHaveBeenLastCalledWith({ profileId: "", ...empty, links: [two.links[0]] });
    });

    it("stops offering more at eight", () => {
      render(<Harness initial={{ ...empty, links: Array.from({ length: 8 }, (_, index) => ({ label: `Site ${index}`, url: `example.com/${index}` })) }} />);
      expect(screen.queryByRole("button", { name: "Add a link" })).toBeNull();
    });
  });

  it("autosaves 500 ms after typing stops", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Jane Doe" } });
    await act(async () => vi.advanceTimersByTimeAsync(499));
    expect(saveBasics).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(saveBasics).toHaveBeenCalledWith({ profileId: "", ...empty, name: "Jane Doe" });
  });

  it("saves right away when leaving a field", async () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("City"), { target: { value: "Rotterdam" } });
    await act(async () => fireEvent.blur(screen.getByLabelText("City")));
    expect(saveBasics).toHaveBeenCalledWith({ profileId: "", ...empty, city: "Rotterdam" });
  });

  it("explains the age option, with the computed age once there's a date of birth", () => {
    render(<Harness />);
    const option = screen.getByRole("checkbox", { name: /Show my age on resumes/ });
    expect(option).not.toBeChecked();
    expect(option).toHaveAccessibleName("Show my age on resumes (add your date of birth first)");

    fireEvent.change(screen.getByLabelText("Date of birth (optional)"), { target: { value: "1992-04-18" } });
    expect(option).toHaveAccessibleName(/^Show my age on resumes \(you're \d+; off by default, as many places advise leaving it out\)$/);
  });

  it("hints at malformed email and web addresses once you leave the field, without blocking the save", async () => {
    render(<Harness />);
    const email = screen.getByLabelText("Email");
    fireEvent.change(email, { target: { value: "jane@" } });
    expect(email).not.toHaveAccessibleDescription();

    await act(async () => fireEvent.blur(email));
    expect(email).toHaveAccessibleDescription("That doesn't look like an email address yet.");
    expect(saveBasics).toHaveBeenCalledWith({ profileId: "", ...empty, email: "jane@" });

    fireEvent.change(email, { target: { value: "jane.doe@example.com" } });
    expect(email).not.toHaveAccessibleDescription();

    fireEvent.click(screen.getByRole("button", { name: "Add a link" }));
    const website = screen.getByLabelText("Link 1: address");
    fireEvent.change(website, { target: { value: "example.com" } });
    await act(async () => fireEvent.blur(website));
    expect(website).not.toHaveAccessibleDescription();
    fireEvent.change(website, { target: { value: "my site" } });
    expect(website).toHaveAccessibleDescription(/doesn't look like a web address/);
  });

  it("saves the age option", async () => {
    render(<Harness initial={{ ...empty, dob: "1992-04-18" }} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Show my age/ }));
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(saveBasics).toHaveBeenCalledWith({ profileId: "", ...empty, dob: "1992-04-18", showAge: true });
  });
});

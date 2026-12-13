import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/toast";
import type { ActionResult } from "@/lib/action";
import { demoProfile } from "@/lib/demo-profile";
import { DEFAULT_SECTION_LAYOUT } from "@/lib/resume-sections";
import { BUILT_IN_THEMES, THEME_STYLE_DEFAULTS } from "@/lib/themes";

import { themeFile } from "@/lib/theme-file";

import { deleteTheme, duplicateTheme, importTheme, saveResumeSections, saveTheme, setBaseResumeLanguage, setBaseTheme, setFitBaseResume, setTailoringCaps } from "./actions";
import { ResumeWorkspace, type ResumeWorkspaceProps } from "./resume-workspace";

vi.mock("./actions", () => ({ setBaseTheme: vi.fn(), saveTheme: vi.fn(), duplicateTheme: vi.fn(), deleteTheme: vi.fn(), importTheme: vi.fn(), saveResumeSections: vi.fn(), setFitBaseResume: vi.fn(), setBaseResumeLanguage: vi.fn(), setTailoringCaps: vi.fn() }));
vi.mock("../profile/profiles-actions", () => ({ newProfile: vi.fn(), renameProfileAction: vi.fn(), deleteProfileAction: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/navigation")>()), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/toast", () => {
  const toast = vi.fn();
  return {
    toast,
    toastResult: <T,>(result: ActionResult<T>) => {
      if (!result.ok) toast(result.error);
      else if (result.toast) toast(result.toast);
      return result;
    },
  };
});

const props: ResumeWorkspaceProps = {
  profileId: "p1",
  profiles: [{ id: "p1", name: "Product Designer" }],
  profile: demoProfile(),
  themes: BUILT_IN_THEMES,
  usage: {},
  baseThemeId: "modern",
  paper: "A4",
  includeReferences: false,
  entrySkills: true,
  language: null,
  sections: DEFAULT_SECTION_LAYOUT,
  fitToPage: false,
};

/** The theme name above the preview, next to "A4 · 1 page". */
const previewLabel = () => screen.getByText(/ · \d+ pages?$/).previousElementSibling?.textContent;

describe("ResumeWorkspace", () => {
  beforeEach(() => {
    vi.mocked(setBaseTheme).mockReset().mockResolvedValue({ ok: true, data: null });
    vi.mocked(saveResumeSections).mockReset().mockResolvedValue({ ok: true, data: null });
    vi.mocked(toast).mockReset();
  });

  describe("the Sections tab (#297)", () => {
    const single = { ...props, baseThemeId: "editorial" };
    const titles = () => within(screen.getByRole("article", { name: "Resume" })).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);

    it("moves a section, shows it in the preview and saves it", async () => {
      render(<ResumeWorkspace {...single} initialPanel="sections" />);
      await userEvent.click(screen.getByRole("button", { name: "Move “Projects” up" }));
      expect(titles().indexOf("Projects")).toBeLessThan(titles().indexOf("Experience"));
      expect(saveResumeSections).toHaveBeenCalledWith(expect.objectContaining({ profileId: "p1", off: [] }));
    });

    it("removes a section, keeps it listed and puts it back", async () => {
      render(<ResumeWorkspace {...single} initialPanel="sections" />);
      await userEvent.click(screen.getByRole("button", { name: "Remove Projects" }));
      expect(titles()).not.toContain("Projects");
      await userEvent.click(screen.getByRole("button", { name: "Put back Projects" }));
      expect(titles()).toContain("Projects");
    });

    it("goes back to what was saved when saving fails", async () => {
      vi.mocked(saveResumeSections).mockResolvedValue({ ok: false, error: "No." });
      render(<ResumeWorkspace {...single} initialPanel="sections" />);
      await userEvent.click(screen.getByRole("button", { name: "Remove Projects" }));
      expect(await screen.findByRole("button", { name: "Remove Projects" })).toBeInTheDocument();
      expect(toast).toHaveBeenCalledWith("No.");
    });

    it("shows each entry's skills as Settings says, until the Base resume says otherwise (E36-3)", async () => {
      const lines = () => screen.getByRole("article", { name: "Resume" }).querySelectorAll("[class*=entrySkills]").length;
      const { unmount } = render(<ResumeWorkspace {...single} initialPanel="sections" />);
      const box = screen.getByRole("checkbox", { name: /^Show each entry's skills/ });
      expect(box).toBeChecked();
      expect(lines()).toBeGreaterThan(0);
      await userEvent.click(box);
      expect(lines()).toBe(0);
      expect(saveResumeSections).toHaveBeenLastCalledWith(expect.objectContaining({ profileId: "p1", entrySkills: false }));
      // The Skills section is still there.
      expect(titles()).toContain("Skills");
      unmount();

      // Turned off in Settings: off here too, and this resume can still have them.
      render(<ResumeWorkspace {...single} entrySkills={false} initialPanel="sections" />);
      expect(screen.getByRole("checkbox", { name: /^Show each entry's skills/ })).not.toBeChecked();
      expect(lines()).toBe(0);
      await userEvent.click(screen.getByRole("checkbox", { name: /^Show each entry's skills/ }));
      expect(lines()).toBeGreaterThan(0);
      expect(saveResumeSections).toHaveBeenLastCalledWith(expect.objectContaining({ entrySkills: true }));
    });

    it("lists a sidebar's sections apart in a sidebar theme", () => {
      render(<ResumeWorkspace {...props} initialPanel="sections" />);
      expect(screen.getByText("Sidebar")).toBeInTheDocument();
      expect(screen.getByText("Main column")).toBeInTheDocument();
    });
  });

  it("leads from each part of the Base resume to where it's written in the profile (E36-11)", () => {
    const [role] = props.profile.experience;
    render(<ResumeWorkspace {...props} baseThemeId="editorial" partNames={{ summary: "Summary", [`experience:${role.id}`]: "Northwind Logistics role" }} />);
    const resume = within(screen.getByRole("article", { name: "Resume" }));
    // Nothing is edited on the Base resume itself.
    expect(resume.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    const part = resume.getByRole("group", { name: "Northwind Logistics role" });
    expect(part).toHaveAttribute("tabindex", "0");
    expect(within(part).getByRole("link", { name: "Edit in profile : Northwind Logistics role" })).toHaveAttribute("href", `/profile?section=experience&profile=p1&entry=${role.id}`);
    expect(within(resume.getByRole("group", { name: "Summary" })).getByRole("link", { name: /^Edit in profile/ })).toHaveAttribute("href", "/profile?section=summary&profile=p1");
    expect(within(resume.getByRole("group", { name: "Name and headline" })).getByRole("link", { name: /^Edit in profile/ })).toHaveAttribute("href", "/profile?section=basics&profile=p1");
  });

  it("links a sidebar's Contact block to Basics too", () => {
    render(<ResumeWorkspace {...props} />);
    expect(within(screen.getByRole("group", { name: "Contact details" })).getByRole("link", { name: /^Edit in profile/ })).toHaveAttribute("href", "/profile?section=basics&profile=p1");
  });

  it("has the header, its actions and the preview in the base theme (RES-1)", () => {
    render(<ResumeWorkspace {...props} />);
    expect(screen.getByRole("heading", { level: 1, name: "Base resume" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/profile?profile=p1");
    expect(screen.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", "/api/pdf?doc=base&profile=p1");
    expect(previewLabel()).toBe("Modern");
    expect(screen.getByText("A4 · 1 page")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Resume" })).toHaveTextContent("Jane Doe");
  });

  it("points to the profile while it's empty, and only then (E11-4)", () => {
    const empty = { ...props.profile, basics: { ...props.profile.basics, name: "" }, skills: [], experience: [], projects: [], education: [] };
    const { unmount } = render(<ResumeWorkspace {...props} profile={empty} />);
    expect(screen.getByRole("note")).toHaveTextContent("Your resume fills in from your profile.");
    expect(within(screen.getByRole("note")).getByRole("link", { name: "Go to your profile" })).toHaveAttribute("href", "/profile");
    unmount();
    // A project alone is a start (PRO-13).
    const { unmount: unmountProjects } = render(<ResumeWorkspace {...props} profile={{ ...empty, projects: props.profile.projects }} />);
    expect(screen.queryByText(/fills in from your profile/)).not.toBeInTheDocument();
    unmountProjects();
    render(<ResumeWorkspace {...props} />);
    expect(screen.queryByText(/fills in from your profile/)).not.toBeInTheDocument();
  });

  it("picks its profile's language from the built-in ones, English by default (E24-2)", async () => {
    vi.mocked(setBaseResumeLanguage).mockResolvedValue({ ok: true, data: null });
    const user = userEvent.setup();
    render(<ResumeWorkspace {...props} />);
    const select = screen.getByLabelText("Language") as HTMLSelectElement;
    expect(select).toHaveDisplayValue("English");
    expect(select.options).toHaveLength(21);
    expect(select).toHaveAccessibleDescription("For its headings and dates. Tailored documents use their application's language.");
    await user.selectOptions(select, "German");
    expect(setBaseResumeLanguage).toHaveBeenLastCalledWith({ profileId: "p1", language: "German" });
    await user.selectOptions(select, "English");
    expect(setBaseResumeLanguage).toHaveBeenLastCalledWith({ profileId: "p1", language: null });
  });

  it("says which profile's it is, and downloads that one (E24-2)", () => {
    render(<ResumeWorkspace {...props} />);
    expect(screen.getByRole("button", { name: /Profile: Product Designer/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/profile?profile=p1");
  });

  it("names the paper size", () => {
    render(<ResumeWorkspace {...props} paper="LETTER" />);
    expect(screen.getByText("US Letter · 1 page")).toBeInTheDocument();
  });

  it("includes references when Settings says so", () => {
    render(<ResumeWorkspace {...props} includeReferences />);
    expect(screen.getByRole("heading", { name: "References" })).toBeInTheDocument();
  });

  it("falls back to the first theme when the base theme is missing", () => {
    render(<ResumeWorkspace {...props} baseThemeId="deleted" />);
    expect(previewLabel()).toBe("Editorial");
  });

  it("shows a picked theme right away and saves it as the base theme (RES-2)", async () => {
    render(<ResumeWorkspace {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Classic theme" }));
    expect(previewLabel()).toBe("Classic");
    expect(screen.getByRole("button", { name: "Classic theme, in use" })).toBeInTheDocument();
    expect(setBaseTheme).toHaveBeenCalledWith({ profileId: "p1", id: "classic" });
  });

  it("goes back to the saved theme when saving fails", async () => {
    vi.mocked(setBaseTheme).mockResolvedValue({ ok: false, error: "That theme doesn't exist anymore." });
    render(<ResumeWorkspace {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Classic theme" }));
    expect(await screen.findByRole("button", { name: "Modern theme, in use" })).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith("That theme doesn't exist anymore.");
  });

  it("previews the draft while you customise, and discards it on Cancel (RES-3)", async () => {
    render(<ResumeWorkspace {...props} />);
    await userEvent.click(screen.getByRole("tab", { name: "Customize" }));
    expect(previewLabel()).toBe("My theme");
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Accent" })).getByRole("radio", { name: "Plum" }));
    const page = screen.getByRole("article", { name: "Resume" });
    expect(page.style.getPropertyValue("--accent")).toBe("#6b4f8a");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("tab", { name: "Themes", selected: true })).toBeInTheDocument();
    expect(previewLabel()).toBe("Modern");
    expect(page.style.getPropertyValue("--accent")).toBe("#2f5d8a");
  });

  it("saves the draft as your base theme (RES-4)", async () => {
    vi.mocked(saveTheme).mockImplementation(async ({ id, ...draft }) => ({
      ok: true,
      // The action fills in a look the draft leaves out, as the database would.
      data: { ...THEME_STYLE_DEFAULTS, ...draft, id: id ?? "c1", builtIn: false },
      toast: `Saved “${draft.name}”. It's now your base resume theme.`,
    }));
    render(<ResumeWorkspace {...props} />);
    await userEvent.click(screen.getByRole("button", { name: /Make your own theme/ }));
    await userEvent.clear(screen.getByLabelText("Theme name"));
    await userEvent.type(screen.getByLabelText("Theme name"), "Blue airy");
    await userEvent.click(within(screen.getByRole("radiogroup", { name: "Spacing" })).getByRole("radio", { name: "Airy" }));
    await userEvent.click(screen.getByRole("button", { name: "Save theme" }));

    expect(saveTheme).toHaveBeenCalledWith(
      expect.objectContaining({ id: null, name: "Blue airy", headFont: "GEIST", density: "AIRY" }),
    );
    expect(toast).toHaveBeenCalledWith("Saved “Blue airy”. It's now your base resume theme.");
    expect(await screen.findByRole("button", { name: "Blue airy theme, in use" })).toBeInTheDocument();
    expect(previewLabel()).toBe("Blue airy");
  });

  it("keeps the draft when saving fails", async () => {
    vi.mocked(saveTheme).mockResolvedValue({ ok: false, error: "Something went wrong." });
    render(<ResumeWorkspace {...props} />);
    await userEvent.click(screen.getByRole("tab", { name: "Customize" }));
    await userEvent.click(screen.getByRole("button", { name: "Save theme" }));
    expect(toast).toHaveBeenCalledWith("Something went wrong.");
    expect(screen.getByLabelText("Theme name")).toHaveValue("My theme");
  });
});

describe("managing themes (E5-7)", () => {
  const custom = { ...BUILT_IN_THEMES[1], id: "c1", name: "Quiet green", builtIn: false };

  beforeEach(() => vi.mocked(toast).mockReset());

  it("duplicates the theme in use, which becomes the one in use", async () => {
    const user = userEvent.setup();
    vi.mocked(duplicateTheme).mockResolvedValueOnce({ ok: true, data: { ...BUILT_IN_THEMES[1], id: "c2", name: "Modern copy", builtIn: false } });
    render(<ResumeWorkspace {...props} />);
    expect(screen.getByText("In use:")).toHaveTextContent("In use: Modern");
    // Built-in themes can't be deleted.
    expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Duplicate Modern" }));
    expect(duplicateTheme).toHaveBeenCalledWith({ profileId: "p1", id: "modern" });
    expect(screen.getByRole("button", { name: "Modern copy theme, in use" })).toBeInTheDocument();
  });

  it("asks before deleting, says how many applications use the theme, then falls back", async () => {
    const user = userEvent.setup();
    vi.mocked(deleteTheme).mockResolvedValueOnce({ ok: true, data: { baseThemeId: "editorial" } });
    render(<ResumeWorkspace {...props} themes={[...BUILT_IN_THEMES, custom]} baseThemeId="c1" usage={{ c1: 2 }} />);
    await user.click(screen.getByRole("button", { name: "Delete Quiet green…" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete “Quiet green”?" });
    expect(dialog).toHaveTextContent("2 applications use it; their documents will use your base theme instead. Editorial becomes your base theme.");
    await user.click(within(dialog).getByRole("button", { name: "Delete theme" }));
    expect(deleteTheme).toHaveBeenCalledWith({ profileId: "p1", id: "c1" });
    expect(screen.queryByRole("button", { name: /Quiet green theme/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editorial theme, in use" })).toBeInTheDocument();
  });

  it("exports the theme in use as a file", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => "blob:theme");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("Modern.dossier-theme.json");
    });
    render(<ResumeWorkspace {...props} />);
    await user.click(screen.getByRole("button", { name: "Export Modern" }));
    expect(click).toHaveBeenCalled();
    const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(JSON.parse(await blob.text())).toEqual(themeFile(BUILT_IN_THEMES.find((theme) => theme.id === "modern")!));
    click.mockRestore();
  });

  it("imports a theme file, and explains one it can't use", async () => {
    const user = userEvent.setup();
    const file = themeFile({ ...BUILT_IN_THEMES[0], name: "Shared" });
    vi.mocked(importTheme).mockResolvedValueOnce({ ok: true, data: { ...BUILT_IN_THEMES[0], id: "c3", name: "Shared", builtIn: false } });
    const { container } = render(<ResumeWorkspace {...props} />);
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    await user.upload(input, new File([JSON.stringify(file)], "Shared.dossier-theme.json", { type: "application/json" }));
    expect(importTheme).toHaveBeenCalledWith({ profileId: "p1", file });
    expect(screen.getByRole("button", { name: "Shared theme, in use" })).toBeInTheDocument();

    await user.upload(input, new File(["{\"hello\":1}"], "other.json", { type: "application/json" }));
    expect(toast).toHaveBeenCalledWith("That file isn't a Dossier theme.");
    expect(importTheme).toHaveBeenCalledTimes(1);
  });
});

describe("Fit to one page (public issue 69)", () => {
  it("saves the choice at once, and says what it does", async () => {
    const user = userEvent.setup();
    vi.mocked(setFitBaseResume).mockResolvedValue({ ok: true, data: null });
    render(<ResumeWorkspace {...props} />);
    const toggle = screen.getByRole("switch", { name: "Fit to one page" });
    expect(toggle).toHaveAccessibleDescription("Off. The resume takes the pages it needs.");
    await user.click(toggle);
    expect(setFitBaseResume).toHaveBeenCalledWith({ profileId: "p1", fit: true });
    // jsdom lays nothing out, so the preview counts one page and nothing is squeezed.
    expect(toggle).toHaveAccessibleDescription("On. It fits as it is.");
  });

  it("switches back when the choice isn't saved", async () => {
    const user = userEvent.setup();
    vi.mocked(setFitBaseResume).mockResolvedValue({ ok: false, error: "Something went wrong on the server. Please try again." });
    render(<ResumeWorkspace {...props} />);
    await user.click(screen.getByRole("switch", { name: "Fit to one page" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Fit to one page" })).toHaveAttribute("aria-checked", "false"));
  });
});

describe("what a tailored resume carries (E36-13)", () => {
  const awards = { id: "s1", title: "Awards", format: "LINES" as const, countsAs: "EXTRA_ACTIVITIES" as const, items: [{ id: "i1", title: "Best Paper", subtitle: "", details: "", link: "", onResumes: true, startYear: null, startMonth: null, endYear: null, endMonth: null, current: false }] };

  it("offers how many projects stay, three to start, or all, and saves the choice at once", async () => {
    const user = userEvent.setup();
    vi.mocked(setTailoringCaps).mockReset().mockResolvedValue({ ok: true, data: null });
    render(<ResumeWorkspace {...props} />);
    const group = screen.getByRole("group", { name: "On a resume tailored to a job" });
    const projects = within(group).getByRole("combobox", { name: "Projects on a tailored resume" });
    expect(projects).toHaveValue("3");
    expect(within(projects).getAllByRole("option").map((option) => option.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "8", "10", "All"]);
    expect(projects).toHaveAccessibleDescription(/The ones that fit the posting best\. The rest wait under “Left out”.*Roles always stay\./);
    await user.selectOptions(projects, "All");
    expect(setTailoringCaps).toHaveBeenCalledWith({ profileId: "p1", projects: 0 });
    expect(projects).toHaveValue("0");
    // The demo profile has no sections of its own, so there's nothing to say about their items.
    expect(within(group).queryByRole("combobox", { name: "Items in each section of your own" })).not.toBeInTheDocument();
  });

  it("offers the same for the items of the user's own sections, once the profile has some", async () => {
    const user = userEvent.setup();
    vi.mocked(setTailoringCaps).mockReset().mockResolvedValue({ ok: true, data: null });
    render(<ResumeWorkspace {...props} profile={{ ...props.profile, customSections: [awards] }} tailoring={{ projects: 7, items: 5 }} />);
    // A count that isn't one of the choices, saved some other way, is still shown.
    const projects = screen.getByRole("combobox", { name: "Projects on a tailored resume" });
    expect(projects).toHaveValue("7");
    expect(within(projects).getAllByRole("option").map((option) => option.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "10", "All"]);
    const items = screen.getByRole("combobox", { name: "Items in each section of your own" });
    expect(items).toHaveValue("5");
    await user.selectOptions(items, "2");
    expect(setTailoringCaps).toHaveBeenCalledWith({ profileId: "p1", items: 2 });
  });

  it("goes back to what was saved when the choice isn't", async () => {
    const user = userEvent.setup();
    vi.mocked(setTailoringCaps).mockReset().mockResolvedValue({ ok: false, error: "Something went wrong on the server. Please try again." });
    render(<ResumeWorkspace {...props} />);
    const projects = screen.getByRole("combobox", { name: "Projects on a tailored resume" });
    await user.selectOptions(projects, "5");
    await waitFor(() => expect(projects).toHaveValue("3"));
  });
});


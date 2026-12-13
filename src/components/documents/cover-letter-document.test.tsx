import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { demoLetterUnits, demoProfile } from "@/lib/demo-profile";
import { BUILT_IN_THEMES } from "@/lib/themes";

import { CoverLetterDocument } from "./cover-letter-document";

const editorial = BUILT_IN_THEMES[0];
const { basics } = demoProfile();
const letter = {
  theme: editorial,
  paper: "A4",
  basics,
  units: demoLetterUnits(),
  company: "Ledgerly",
  location: "Amsterdam",
  tone: "WARM",
  date: new Date(Date.UTC(2026, 8, 27)),
  dateFormat: "DAY_MONTH_YEAR",
} as const;

describe("CoverLetterDocument", () => {
  it("renders the prototype's letter", () => {
    const { container } = render(<CoverLetterDocument {...letter} />);
    expect(container.firstChild).toMatchSnapshot();
  });

  it("has a sender, date, recipient, greeting, paragraphs and sign-off (APP-10)", () => {
    render(<CoverLetterDocument {...letter} dateFormat="MONTH_DAY_YEAR" tone="FORMAL" />);
    const page = screen.getByRole("article", { name: "Cover letter" });
    expect(page).toHaveTextContent(/^Jane Doejane\.doe@example\.com/);
    expect(screen.getByText("September 27, 2026")).toBeInTheDocument();
    expect(screen.getByText("Ledgerly · Hiring team")).toBeInTheDocument();
    expect(screen.getByText("Dear Ledgerly team,")).toBeInTheDocument();
    expect(page.querySelectorAll("[data-unit^='paragraph:']")).toHaveLength(4);
    expect(page).toHaveTextContent(/Kind regards,Jane Doe$/);
  });

  it("shows a link in the sender as what it's called, opening its address (E36-2)", () => {
    const units = [{ id: "sender", label: "Sender", text: "Jane Doe\njane.doe@example.com · [LinkedIn](linkedin.com/in/janedoe-example) · example.com" }, ...demoLetterUnits()];
    render(<CoverLetterDocument {...letter} units={units} />);
    expect(screen.getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://linkedin.com/in/janedoe-example");
    expect(screen.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com/");
    expect(screen.getByRole("article", { name: "Cover letter" })).not.toHaveTextContent("[LinkedIn]");
  });

  it("takes a theme's page colour, edge bar and name style, and none of its other ornaments (E35-11)", () => {
    const theme = (id: string) => BUILT_IN_THEMES.find((entry) => entry.id === id)!;
    const page = () => screen.getByRole("article", { name: "Cover letter" });
    const { rerender } = render(<CoverLetterDocument {...letter} />);
    expect(page().className).not.toMatch(/bleed/);
    expect(screen.getByText("Jane Doe", { selector: "[class*=senderName]" }).className).not.toMatch(/senderNameLarge/);

    // Poster: the page fades down, the name is large; no photo, word, quote mark or dark panel.
    rerender(<CoverLetterDocument {...letter} theme={theme("poster")} />);
    expect(page().className).toMatch(/bleed/);
    expect(page().className).not.toMatch(/split|darkSidebar|quoteMark|scriptHeadline/);
    expect(page().style.getPropertyValue("--sheet-bg")).toMatch(/^linear-gradient\(180deg/);
    expect(page().firstElementChild!.className).toMatch(/sheetLayer/);
    expect(page().querySelector("[class*=verticalWord], [class*=glow], img")).toBeNull();
    const name = screen.getByText("Jane Doe", { selector: "[class*=senderName]" });
    expect(name.className).toMatch(/senderNameLarge/);
    expect(name.className).not.toMatch(/senderNameCaps/);

    // Spine: the bar on every sheet, the name in capitals.
    rerender(<CoverLetterDocument {...letter} theme={theme("spine")} />);
    expect(page().className).toMatch(/edgeBar/);
    expect(page().style.getPropertyValue("--pad-start")).toBe("78");
    expect(screen.getByText("Jane Doe", { selector: "[class*=senderName]" }).className).toMatch(/senderNameCaps/);

    // Halo's glow and handwriting stay on the resume.
    rerender(<CoverLetterDocument {...letter} theme={theme("halo")} />);
    expect(page().querySelector("[class*=glow]")).toBeNull();
    expect(page().style.getPropertyValue("--sheet-bg")).toMatch(/^#/);
  });

  it("puts the sender on the banner of a banner theme, in a single column whatever the theme's layout", () => {
    const sidebarTheme = BUILT_IN_THEMES.find((theme) => theme.id === "console")!;
    render(<CoverLetterDocument {...letter} theme={{ ...sidebarTheme, headerStyle: "BANNER" }} />);
    const page = screen.getByRole("article", { name: "Cover letter" });
    expect(page.className).toMatch(/banner/);
    expect(page.className).not.toMatch(/split/);
    expect(page.style.getPropertyValue("--on-accent")).toBe("#ffffff");
  });

  it("closes with its saved sign-off unit, not as a paragraph", () => {
    render(<CoverLetterDocument {...letter} units={[...demoLetterUnits(), { id: "sign-off", label: "Sign-off", text: "Best wishes," }]} />);
    const page = screen.getByRole("article", { name: "Cover letter" });
    expect(page.querySelectorAll("[data-unit^='paragraph:']")).toHaveLength(4);
    expect(page).toHaveTextContent(/Best wishes,Jane Doe$/);
  });

  it("uses the model's sign-off when it has one", () => {
    render(<CoverLetterDocument {...letter} signOff="Met vriendelijke groet," />);
    expect(screen.getByText("Met vriendelijke groet,")).toBeInTheDocument();
  });

  it("addresses the hiring team when the company is unknown", () => {
    render(<CoverLetterDocument {...letter} company="" location="" />);
    expect(screen.getByText("Hiring team")).toBeInTheDocument();
    expect(screen.getByText("Dear hiring team,")).toBeInTheDocument();
  });

  it("writes a Persian letter right to left (E5-8)", () => {
    render(
      <CoverLetterDocument
        {...letter}
        units={[{ id: "paragraph:1", label: "Opening", text: "با سلام، از دیدن این فرصت خوشحال شدم." }]}
        language="Persian"
      />,
    );
    expect(screen.getByRole("article", { name: "Cover letter" })).toHaveAttribute("dir", "rtl");
    expect(screen.getByRole("article", { name: "Cover letter" })).toHaveAttribute("lang", "fa");
  });
});

describe("parts left out of a letter (E36-8)", () => {
  it("draws none of them, whether the letter stores them or shows them from the profile", () => {
    const { container, rerender } = render(<CoverLetterDocument {...letter} leftOut={["date", "greeting", "recipient"]} />);
    const parts = () => [...container.querySelectorAll("[data-unit]")].map((part) => part.getAttribute("data-unit"));
    expect(parts()).toEqual(["sender", ...demoLetterUnits().map((unit) => unit.id), "sign-off", "signature"]);
    expect(screen.queryByText("Dear Ledgerly team,")).not.toBeInTheDocument();
    expect(screen.queryByText("27 September 2026")).not.toBeInTheDocument();

    rerender(<CoverLetterDocument {...letter} leftOut={["sender", "sign-off"]} />);
    expect(parts()).toEqual(["date", "recipient", "greeting", ...demoLetterUnits().map((unit) => unit.id), "signature"]);
    expect(screen.queryByText("Warm regards,")).not.toBeInTheDocument();
  });

  it("closes with nothing when both the sign-off and the name are left out", () => {
    const { container } = render(<CoverLetterDocument {...letter} leftOut={["sign-off", "signature"]} />);
    expect(container.querySelector("[class*=signOff]")).toBeNull();
    expect(container.querySelector('[data-unit="greeting"]')).not.toBeNull();
  });
});

describe("the letter's own frame (E8-11)", () => {
  it("draws its stored sender, date, recipient, greeting and signature instead of the defaults", () => {
    const units = [
      { id: "sender", label: "Sender", text: "Jane M. Doe\nRotterdam · jane@example.com\nwww.example.com" },
      { id: "date", label: "Date", text: "Rotterdam, 3. Oktober 2026" },
      { id: "recipient", label: "Recipient", text: "Ledgerly GmbH\nz. Hd. Frau Doe\nHamburg" },
      { id: "greeting", label: "Greeting", text: "Sehr geehrte Frau Doe," },
      { id: "paragraph:1", label: "Opening", text: "Mit großem Interesse habe ich Ihre Anzeige gelesen." },
      { id: "sign-off", label: "Sign-off", text: "Mit freundlichen Grüßen" },
      { id: "signature", label: "Signature", text: "Jane M. Doe" },
    ];
    render(<CoverLetterDocument {...letter} units={units} language="German" />);
    const page = screen.getByRole("article", { name: "Cover letter" });
    expect(page).toHaveAttribute("lang", "de");
    expect(page.querySelector("[data-unit='sender'] p")).toHaveTextContent("Jane M. Doe");
    // Each line after the name is a contact line, its items between " · ".
    expect([...page.querySelectorAll("[data-unit='sender'] bdi")].map((item) => item.textContent)).toEqual(["Rotterdam", "jane@example.com", "www.example.com"]);
    expect(screen.getByText("Rotterdam, 3. Oktober 2026")).toBeInTheDocument();
    expect([...page.querySelectorAll("[data-unit='recipient'] p")].map((line) => line.textContent)).toEqual(["Ledgerly GmbH", "z. Hd. Frau Doe", "Hamburg"]);
    expect(screen.getByText("Sehr geehrte Frau Doe,")).toBeInTheDocument();
    expect(page).toHaveTextContent(/Mit freundlichen GrüßenJane M\. Doe$/);
    expect(page).not.toHaveTextContent(/Dear|Hiring team/);
  });

  it("fills in only the parts a letter doesn't store", () => {
    render(<CoverLetterDocument {...letter} units={[{ id: "greeting", label: "Greeting", text: "Hello Ledgerly!" }, ...demoLetterUnits()]} />);
    expect(screen.getByText("Hello Ledgerly!")).toBeInTheDocument();
    expect(screen.getByText("27 September 2026")).toBeInTheDocument();
    expect(screen.queryByText("Dear Ledgerly team,")).not.toBeInTheDocument();
  });
});

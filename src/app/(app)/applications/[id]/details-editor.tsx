"use client";

import { Popover } from "radix-ui";
import { useState, type ReactNode } from "react";

import { MoveButton } from "@/components/reorder-controls";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Textarea } from "@/components/ui/textarea";
import type { CustomSectionFormat } from "@/generated/prisma/enums";
import type { HeaderEdit, TitleLine } from "@/lib/own-edits";
import { emptyTitleLine, hasSomethingToShow, type EntryKind, type NewEntry } from "@/lib/own-entries";
import { CUSTOM_SECTION_FORMATS } from "@/lib/profile";

import { LinksField } from "../../profile/basics-section";
import { MonthYearField } from "../../profile/month-year-field";

// The forms that change what a tailored resume shows of the profile besides
// its text: the header and an entry's title line (E36-5), the skills on an
// entry's line (E36-6), and a new entry or a section of the resume's own
// (E36-7). Each opens next to its part, in a popover, so the page keeps its
// layout while it's filled in, and saves to this application alone.

/** The popover a part's form opens in, placed under the part, or under the button that opened it. */
export function DetailsPopover({ children, align = "start" }: { children: ReactNode; align?: "start" | "end" }) {
  return (
    <Popover.Portal>
      <Popover.Content
        side="bottom"
        align={align}
        sideOffset={8}
        collisionPadding={12}
        className="z-30 max-h-(--radix-popover-content-available-height) w-[min(480px,calc(100vw-24px))] overflow-y-auto rounded-card border border-line-popover bg-card p-4 shadow-menu"
      >
        {children}
      </Popover.Content>
    </Popover.Portal>
  );
}

/** What every such form has around its fields: what it changes, that it's for this resume alone, and Cancel and Save. */
function EditorForm({
  title,
  note = "For this resume only. Your profile stays as it is.",
  saving,
  save = "Save",
  canSave = true,
  more,
  onSubmit,
  onCancel,
  children,
}: {
  title: string;
  note?: string;
  saving: boolean;
  /** What the button that saves is called. */
  save?: string;
  canSave?: boolean;
  /** More to do from here, at the start of the buttons' row. */
  more?: ReactNode;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="flex flex-col gap-4"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="flex flex-col gap-1">
        <p className="text-[13.5px] font-medium text-ink">{title}</p>
        <p className="text-label text-pretty text-muted">{note}</p>
      </div>
      <fieldset className="grid grid-cols-2 gap-x-3 gap-y-4" disabled={saving}>
        {children}
      </fieldset>
      {/* Always in reach, however long the form: it stays at the foot of the popover while the fields scroll. */}
      <div className="sticky -bottom-4 -mx-4 -mb-4 flex flex-wrap items-center justify-end gap-1.5 border-t border-line-card bg-card px-4 py-3">
        {more && <span className="mr-auto flex items-center gap-3">{more}</span>}
        <Button type="button" variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving || !canSave}>
          {saving ? "Saving…" : save}
        </Button>
      </div>
    </form>
  );
}

type Span = Pick<Extract<TitleLine, { kind: "experience" }>, "startYear" | "startMonth" | "endYear" | "endMonth" | "current">;

/** When it started and ended, or that it's still going. */
function SpanFields({ value, onChange, ended, ongoing }: { value: Span; onChange: (span: Partial<Span>) => void; ended: string; ongoing: string }) {
  return (
    <>
      <MonthYearField label="Started" value={{ month: value.startMonth, year: value.startYear }} onChange={({ month, year }) => onChange({ startMonth: month, startYear: year })} />
      <div className="flex flex-col gap-2.5">
        <MonthYearField label={ended} value={{ month: value.endMonth, year: value.endYear }} onChange={({ month, year }) => onChange({ endMonth: month, endYear: year })} disabled={value.current} />
        <Checkbox label={ongoing} checked={value.current} onChange={(event) => onChange({ current: event.target.checked })} />
      </div>
    </>
  );
}

/** The header of a tailored resume: the name, the headline and the contact details. */
export function HeaderEditor({ value, saving, onSave, onCancel }: { value: HeaderEdit; saving: boolean; onSave: (header: HeaderEdit) => void; onCancel: () => void }) {
  const [header, setHeader] = useState(value);
  const set = (change: Partial<HeaderEdit>) => setHeader((now) => ({ ...now, ...change }));
  return (
    <EditorForm title="Name and contact details" saving={saving} onSubmit={() => onSave(header)} onCancel={onCancel}>
      <Input className="col-span-2" label="Name" autoComplete="off" maxLength={200} value={header.name} onChange={(event) => set({ name: event.target.value })} autoFocus />
      <Input className="col-span-2" label="Headline" maxLength={300} value={header.headline} onChange={(event) => set({ headline: event.target.value })} />
      <Input label="Email" type="email" autoComplete="off" maxLength={320} value={header.email} onChange={(event) => set({ email: event.target.value })} />
      <Input label="Phone" autoComplete="off" maxLength={60} value={header.phone} onChange={(event) => set({ phone: event.target.value })} />
      <Input label="City" autoComplete="off" maxLength={120} value={header.city} onChange={(event) => set({ city: event.target.value })} />
      <Input label="Country" autoComplete="off" maxLength={120} value={header.country} onChange={(event) => set({ country: event.target.value })} />
      <LinksField links={header.links} onChange={(links) => set({ links })} onLeave={() => {}} note="Each shows with what you call it here, or as its address: this resume's Sections say which." />
    </EditorForm>
  );
}

/** A skill of an entry, and whether its line shows it on this resume. */
export type EntrySkill = { id: string; name: string; shown: boolean };

/**
 * The skills a role's or project's "Skills · …" line shows on this resume
 * (E36-6): untick one to leave it off, and move one to change the order.
 */
function SkillsShown({ skills, onChange }: { skills: EntrySkill[]; onChange: (skills: EntrySkill[]) => void }) {
  const move = (from: number, to: number) => {
    const next = [...skills];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <fieldset className="col-span-2 flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-label text-muted">Skills on its line</legend>
      <ul className="flex flex-col gap-1">
        {skills.map((skill, index) => (
          <li key={skill.id} className="flex items-center gap-1 rounded-control border border-line-card py-1 pr-1.5 pl-2.5">
            <Checkbox className="min-w-0 flex-1" label={skill.name} checked={skill.shown} onChange={(event) => onChange(skills.map((entry) => (entry.id === skill.id ? { ...entry, shown: event.target.checked } : entry)))} />
            <MoveButton label={`Move “${skill.name}” up`} disabled={index === 0} onClick={() => move(index, index - 1)}>
              ↑
            </MoveButton>
            <MoveButton label={`Move “${skill.name}” down`} disabled={index === skills.length - 1} onClick={() => move(index, index + 1)}>
              ↓
            </MoveButton>
          </li>
        ))}
      </ul>
      <p className="text-label text-pretty text-muted">Your profile keeps every one of them with this entry.</p>
    </fieldset>
  );
}

/** A title line's fields, for the kind of entry it heads: in an entry's Details, and in a new entry's form. */
function TitleLineFields({ line, set, focus = true }: { line: TitleLine; set: (change: object) => void; focus?: boolean }) {
  const link = (label = "Link", placeholder = "example.org", first = false) => (
    <Input className="col-span-2" label={label} placeholder={placeholder} maxLength={500} value={"link" in line ? line.link : ""} onChange={(event) => set({ link: event.target.value })} autoFocus={focus && first} />
  );
  switch (line.kind) {
    case "experience":
      return (
        <>
          <Input className="col-span-2" label="Role" maxLength={200} value={line.role} onChange={(event) => set({ role: event.target.value })} autoFocus={focus} />
          <Input className="col-span-2" label="Company or organisation" maxLength={200} value={line.company} onChange={(event) => set({ company: event.target.value })} />
          <Input className="col-span-2" label="About the company or role" hint="One line, in italics under the role." maxLength={300} value={line.descriptor} onChange={(event) => set({ descriptor: event.target.value })} />
          <SpanFields value={line} onChange={set} ended="Ended" ongoing="Still there" />
        </>
      );
    case "project":
      return (
        <>
          <Input className="col-span-2" label="Project" maxLength={200} value={line.name} onChange={(event) => set({ name: event.target.value })} autoFocus={focus} />
          {link("Link", "github.com/you/project")}
          <SpanFields value={line} onChange={set} ended="Finished" ongoing="Still working on it" />
        </>
      );
    case "education":
      return (
        <>
          <Input className="col-span-2" label="Degree or course" maxLength={200} value={line.degree} onChange={(event) => set({ degree: event.target.value })} autoFocus={focus} />
          <Input className="col-span-2" label="School" maxLength={200} value={line.school} onChange={(event) => set({ school: event.target.value })} />
          <SpanFields value={line} onChange={set} ended="Finished" ongoing="Still studying" />
        </>
      );
    case "certification":
      return (
        <>
          <Input className="col-span-2" label="Issued by" maxLength={200} value={line.issuer} onChange={(event) => set({ issuer: event.target.value })} autoFocus={focus} />
          <MonthYearField label="Obtained" value={{ month: line.month, year: line.year }} onChange={({ month, year }) => set({ month, year })} />
          <MonthYearField label="Expires" value={{ month: line.expiryMonth, year: line.expiryYear }} onChange={({ month, year }) => set({ expiryMonth: month, expiryYear: year })} />
          <Input className="col-span-2" label="Credential ID" maxLength={200} value={line.credentialId} onChange={(event) => set({ credentialId: event.target.value })} />
          {link("Link", "verify.example.org/IDI-20481")}
        </>
      );
    case "publication":
      return link("Link", "doi.org/10.1000/xyz123, or just the DOI", true);
    case "custom-entry":
      return (
        <>
          <Input className="col-span-2" label="Title" maxLength={3000} value={line.title} onChange={(event) => set({ title: event.target.value })} autoFocus={focus} />
          <Input className="col-span-2" label="Where or with whom" maxLength={300} value={line.subtitle} onChange={(event) => set({ subtitle: event.target.value })} />
          <SpanFields value={line} onChange={set} ended="Finished" ongoing="Still going" />
          {link()}
        </>
      );
    case "custom-line":
      return link("Link", "example.org", true);
  }
}

/**
 * An entry's details: its title line, which is what the resume draws around
 * the entry's own text (E36-5), and for a role or a project that shows them,
 * the skills on its line (E36-6). A part this resume added says so, and can
 * be copied to the profile from here (E36-7).
 */
export function TitleLineEditor({
  name,
  value,
  skills: entrySkills,
  saving,
  onSave,
  onCancel,
  onAddToProfile,
}: {
  name: string;
  value: TitleLine;
  /** The entry's skills, the ones its line shows first; left out where there's no such line. */
  skills?: EntrySkill[];
  saving: boolean;
  /** `skills` are the ids its line shows, in order, when there's a line to choose for. */
  onSave: (line: TitleLine, skills?: string[]) => void;
  onCancel: () => void;
  /** "Add to my profile too", for a part that's this resume's alone. */
  onAddToProfile?: () => void;
}) {
  const [line, setLine] = useState(value);
  const [skills, setSkills] = useState(entrySkills);
  const set = (change: object) => setLine((now) => ({ ...now, ...change }) as TitleLine);
  return (
    <EditorForm
      title={name}
      note={onAddToProfile ? "Only this resume has it. Your profile stays as it is, unless you add it there too." : undefined}
      saving={saving}
      more={
        onAddToProfile && (
          <Button type="button" variant="text" size="sm" onClick={onAddToProfile} disabled={saving}>
            Add to my profile too
          </Button>
        )
      }
      onSubmit={() => onSave(line, skills?.filter((skill) => skill.shown).map((skill) => skill.id))}
      onCancel={onCancel}
    >
      <TitleLineFields line={line} set={set} />
      {skills && skills.length > 0 && <SkillsShown skills={skills} onChange={setSkills} />}
    </EditorForm>
  );
}

/** What a new entry's own text is called and how it's typed, by the kind of entry: a name or a citation comes first, what was done comes after the title line. */
const ENTRY_TEXT: Record<EntryKind, { label: string; hint?: string; placeholder?: string; first: boolean; lines: number }> = {
  experience: { label: "What you did there", hint: "One point per line.", first: false, lines: 4 },
  project: { label: "What you built", hint: "One point per line.", first: false, lines: 4 },
  education: { label: "Notes", placeholder: "Thesis, honours, anything worth mentioning", first: false, lines: 2 },
  certification: { label: "Certification", placeholder: "Certified Accessibility Specialist", first: true, lines: 1 },
  publication: { label: "Citation", placeholder: "Doe, J., & Roe, R. (2025). A study of things. *Journal of Studies*, 12(3), 45–67.", first: true, lines: 3 },
  "custom-entry": { label: "Details", hint: "One point per line.", first: false, lines: 3 },
  "custom-line": { label: "Text", placeholder: "Best Paper Award, CHI 2023", first: true, lines: 2 },
  "custom-inline": { label: "Item", placeholder: "Climbing", first: true, lines: 1 },
};
/** The kinds whose text the AI writes on a resume: the others stay word for word, as in the profile. */
const WRITTEN_KINDS: readonly EntryKind[] = ["experience", "project", "education"];

/** A new entry's fields: its title line and its own text, in the order they read. */
function NewEntryFields({ kind, entry, onChange, focus = true }: { kind: EntryKind; entry: NewEntry; onChange: (entry: NewEntry) => void; focus?: boolean }) {
  const about = ENTRY_TEXT[kind];
  const text =
    about.lines === 1 ? (
      <Input className="col-span-2" label={about.label} placeholder={about.placeholder} value={entry.text} onChange={(event) => onChange({ ...entry, text: event.target.value })} autoFocus={focus && about.first} />
    ) : (
      <Textarea className="col-span-2" label={about.label} hint={about.hint} placeholder={about.placeholder} rows={about.lines} maxLength={10_000} value={entry.text} onChange={(event) => onChange({ ...entry, text: event.target.value })} autoFocus={focus && about.first} />
    );
  return (
    <>
      {about.first && text}
      {entry.line && <TitleLineFields line={entry.line} set={(change) => onChange({ ...entry, line: { ...entry.line, ...change } as TitleLine })} focus={focus && !about.first} />}
      {!about.first && text}
    </>
  );
}

/** What "Write it" needs to be offered: an AI provider, a kind of entry the AI writes, and a line or notes to write from. */
const canWrite = (kind: EntryKind, aiReady: boolean) => aiReady && WRITTEN_KINDS.includes(kind);

/** An entry the profile has and this resume doesn't. */
export type FromProfile = { unitId: string; label: string };

/**
 * "Add" on a section of a tailored resume (E36-7): an entry from the profile
 * that the resume doesn't hold, or one the profile doesn't have, filled in
 * here. "Write it" adds it with what was typed as its notes and has the AI
 * write its text from those alone.
 */
export function AddEntryForm({
  sectionName,
  kind,
  fromProfile = [],
  aiReady,
  saving,
  onAdd,
  onAddFromProfile,
  onSectionToProfile,
  onCancel,
}: {
  sectionName: string;
  kind: EntryKind;
  fromProfile?: FromProfile[];
  /** "Add this section to my profile too", for a section that's this resume's alone and one part, so it has no Details of its own. */
  onSectionToProfile?: () => void;
  aiReady: boolean;
  saving: boolean;
  /** `write` asks for the AI to write its text once it's added. */
  onAdd: (entry: NewEntry, write: boolean) => void;
  onAddFromProfile: (unitId: string) => void;
  onCancel: () => void;
}) {
  const [entry, setEntry] = useState<NewEntry>({ line: emptyTitleLine(kind), text: "" });
  const ready = hasSomethingToShow(entry);
  return (
    <EditorForm
      title={`Add to ${sectionName}`}
      note="Only this resume gets it. You can add it to your profile too, afterwards."
      saving={saving}
      save="Add"
      canSave={ready}
      more={
        canWrite(kind, aiReady) ? (
          <Button type="button" variant="secondary" size="sm" disabled={saving || !ready || !entry.text.trim()} title="Say what it was about, or paste rough notes: the AI writes it from that alone." onClick={() => onAdd(entry, true)}>
            Write it
          </Button>
        ) : (
          onSectionToProfile && (
            <Button type="button" variant="text" size="sm" disabled={saving} onClick={onSectionToProfile}>
              Add this section to my profile too
            </Button>
          )
        )
      }
      onSubmit={() => onAdd(entry, false)}
      onCancel={onCancel}
    >
      {fromProfile.length > 0 && (
        <div className="col-span-2 flex flex-col gap-1.5">
          <p className="text-label text-muted">From your profile</p>
          <ul className="flex flex-col gap-1.5">
            {fromProfile.map((part) => (
              <li key={part.unitId} className="flex items-center gap-2 rounded-control border border-dashed border-line-card px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate text-sm">{part.label}</span>
                <Button type="button" variant="text" size="sm" onClick={() => onAddFromProfile(part.unitId)}>
                  Add <span className="sr-only">{part.label}</span>
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-label text-muted">Or something your profile doesn&apos;t have</p>
        </div>
      )}
      <NewEntryFields kind={kind} entry={entry} onChange={setEntry} focus={fromProfile.length === 0} />
      {canWrite(kind, aiReady) && <p className="col-span-2 -mt-2 text-label text-pretty text-muted">Or say what it was about in a line or rough notes, and Write it turns that into its text.</p>}
    </EditorForm>
  );
}

const FORMAT_KINDS = { ENTRIES: "custom-entry", LINES: "custom-line", INLINE: "custom-inline" } as const satisfies Record<CustomSectionFormat, EntryKind>;

/** "A section of its own" (E36-7): its name, one of the three formats the profile's own sections have, and its first item. */
export function NewSectionForm({ saving, onAdd, onCancel }: { saving: boolean; onAdd: (section: { title: string; format: CustomSectionFormat; entry: NewEntry }) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<CustomSectionFormat>("LINES");
  const [entry, setEntry] = useState<NewEntry>({ line: emptyTitleLine(FORMAT_KINDS.LINES), text: "" });
  const choose = (next: CustomSectionFormat) => {
    setFormat(next);
    // The item's text stays; its other fields are the new format's.
    setEntry((now) => ({ line: emptyTitleLine(FORMAT_KINDS[next]), text: now.text }));
  };
  return (
    <EditorForm
      title="A section of its own"
      note="Only this resume gets it. You can add it to your profile too, afterwards."
      saving={saving}
      save="Add section"
      canSave={title.trim() !== "" && hasSomethingToShow(entry)}
      onSubmit={() => onAdd({ title, format, entry })}
      onCancel={onCancel}
    >
      <Input className="col-span-2" label="Section name" placeholder="Awards" maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
      <fieldset className="col-span-2 flex min-w-0 flex-col gap-1.5">
        <legend className="mb-1.5 text-label text-muted">Format</legend>
        <SegmentedControl aria-label="Format" value={format} onValueChange={choose} options={CUSTOM_SECTION_FORMATS.map(({ value, label }) => ({ value, label }))} />
        <p className="text-label text-pretty text-muted">{CUSTOM_SECTION_FORMATS.find((option) => option.value === format)?.hint}</p>
      </fieldset>
      <p className="col-span-2 -mb-1 text-label text-ink">Its first item</p>
      <NewEntryFields key={format} kind={FORMAT_KINDS[format]} entry={entry} onChange={setEntry} focus={false} />
    </EditorForm>
  );
}

/**
 * "Add below" on a letter's greeting or one of its paragraphs (E36-8): a new
 * paragraph, as typed, or written by the AI from a line saying what it's for.
 */
export function ParagraphForm({ aiReady, saving, onAdd, onCancel }: { aiReady: boolean; saving: boolean; onAdd: (text: string, write: boolean) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const ready = text.trim() !== "";
  return (
    <EditorForm
      title="A new paragraph"
      note={aiReady ? "Write it yourself, or say in a line what it's for and Write it does the rest." : "It goes right below this part."}
      saving={saving}
      save="Add"
      canSave={ready}
      more={
        aiReady && (
          <Button type="button" variant="secondary" size="sm" disabled={saving || !ready} title="The AI writes the paragraph from your line, in the letter's tone and language." onClick={() => onAdd(text, true)}>
            Write it
          </Button>
        )
      }
      onSubmit={() => onAdd(text, false)}
      onCancel={onCancel}
    >
      <Textarea className="col-span-2" label="Paragraph" placeholder="Why this company, in your own words. Or: “why I want to move into payments”" rows={5} maxLength={5000} value={text} onChange={(event) => setText(event.target.value)} autoFocus />
    </EditorForm>
  );
}

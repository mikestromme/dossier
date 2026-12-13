"use client";

import { Popover } from "radix-ui";
import { useState, type ReactNode } from "react";

import { EntrySkillsChoice } from "@/components/documents/entry-skills-choice";
import { LinksChoice } from "@/components/documents/links-choice";
import { SectionOrderList } from "@/components/documents/section-order-list";
import type { EditedPart } from "@/lib/profile-update";
import { Button } from "@/components/ui/button";
import { arrangedSections, isCustomKey, sectionHeading, withHeading, withMoved, type SectionLayout } from "@/lib/resume-sections";

/**
 * "Sections ▾" above the Resume tab's preview (#297): this resume's sections
 * to reorder, rename (#339) and remove, and what the base has that this resume
 * hasn't, to add. A section only arrives here when it's added, never on its own.
 */
export function SectionsMenu({
  sections,
  present,
  base,
  nameOf,
  isSidebar,
  sidebar,
  own,
  ownCopy,
  canUpdate,
  editedParts = [],
  onUpdate,
  onChange,
  onAdd,
  onFollowBase,
  hasLinks = false,
  entrySkills = true,
  newParts = [],
  renderNew,
  newOpen = null,
  onNewOpen,
}: {
  sections: SectionLayout;
  /** The sections this resume has content for. */
  present: string[];
  /** The sections the profile has content for. */
  base: string[];
  nameOf: (key: string) => string;
  /** Whether a sidebar layout keeps the section in its sidebar. */
  isSidebar: (key: string) => boolean;
  sidebar: boolean;
  /** It has an order of its own, rather than following the base resume's. */
  own: boolean;
  /** It's drawn from its own copy of the profile, since it was sent (#299) or changed by hand (E36-4): nothing from the profile reaches it unless it's added or updated here. */
  ownCopy: "sent" | "edited" | null;
  /** "Update from profile" would change what the resume shows (#301). */
  canUpdate: boolean;
  /** The parts edited by hand here that the profile has differently now (E36-10): the update asks about each. */
  editedParts?: EditedPart[];
  /** `take` are the parts that take the profile's version; the others stay as edited here. */
  onUpdate: (take: string[]) => void;
  onChange: (next: SectionLayout) => void;
  onAdd: (key: string) => void;
  onFollowBase?: () => void;
  /** The profile has links, so this resume says how it shows them (E36-2). */
  hasLinks?: boolean;
  /** Settings → "Show each entry's skills" (E36-3), which this resume follows until it says otherwise. */
  entrySkills?: boolean;
  /** What this resume can get that its profile doesn't have (E36-7): an entry in a built-in section, or a section of its own. */
  newParts?: { key: string; label: string }[];
  /** The form for one of them, which takes the menu's place while it's open. */
  renderNew?: (key: string, close: () => void) => ReactNode;
  newOpen?: string | null;
  onNewOpen?: (key: string | null) => void;
}) {
  // The parts edited by hand that take the profile's version in the next update (E36-10); the others stay as edited.
  const [take, setTake] = useState<string[]>([]);
  const arranged = arrangedSections(sections.order, [...new Set([...present, ...base])].filter(isCustomKey));
  const on = arranged.filter((key) => present.includes(key) && !sections.off.includes(key));
  const removed = arranged.filter((key) => present.includes(key) && sections.off.includes(key));
  const fresh = arranged.filter((key) => base.includes(key) && !present.includes(key));

  return (
    <Popover.Root onOpenChange={(open) => !open && onNewOpen?.(null)}>
      <Popover.Trigger asChild>
        <Button variant="text" size="sm" className="data-[state=open]:text-ink">
          Sections
          {(fresh.length > 0 || canUpdate) && (
            <span className="text-meta text-muted">{[fresh.length > 0 && `${fresh.length} to add`, canUpdate && "update"].filter(Boolean).join(" · ")}</span>
          )}
          <span aria-hidden="true" className="text-[10px]">
            ▼
          </span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={`z-30 flex max-h-(--radix-popover-content-available-height) flex-col gap-4 overflow-y-auto rounded-card border border-line-popover bg-card p-4 shadow-menu ${newOpen ? "w-[min(480px,calc(100vw-16px))]" : "w-[min(380px,calc(100vw-16px))]"}`}
        >
          {newOpen && renderNew ? renderNew(newOpen, () => onNewOpen?.(null)) : sectionsList()}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );

  /** The menu itself: the sections, what to add, and this resume's choices. Called, not mounted, so its rows keep their state. */
  function sectionsList() {
    return (
      <>
          <p className="text-label text-muted">Sections on this resume</p>
          {ownCopy && (
            <p className="text-label text-pretty text-muted">
              {ownCopy === "sent" ? "This resume was sent" : "You changed this resume by hand"}, so changes to your profile don&apos;t reach it. Anything you change here does.
            </p>
          )}
          {canUpdate && (
            <div className="flex flex-col items-start gap-1.5 rounded-control bg-paper p-3">
              <p className="text-label text-pretty text-muted">
                {ownCopy
                  ? "Your profile has changed since. Updating brings in titles, dates, contact details and new items in these sections. The text on this resume stays, nothing leaves it, and what you changed here by hand stays as it is."
                  : "Your profile has new items for these sections. Updating adds them in your profile's own words."}
              </p>
              {editedParts.length > 0 && (
                <div className="flex w-full flex-col gap-3">
                  <p className="text-label text-pretty text-ink">You changed {editedParts.length === 1 ? "this part" : "these parts"} here, and your profile has {editedParts.length === 1 ? "it" : "them"} differently. Which one does this resume keep?</p>
                  {editedParts.map((part) => (
                    <fieldset key={part.part} className="flex min-w-0 flex-col gap-1.5">
                      <legend className="mb-1 text-label font-medium text-ink">{part.name}</legend>
                      {(
                        [
                          { value: "here", label: "This resume's", text: part.here },
                          { value: "profile", label: "Your profile's", text: part.inProfile },
                        ] as const
                      ).map((choice) => (
                        <label key={choice.value} className="flex cursor-pointer items-start gap-2.5 rounded-control border border-line-card bg-card px-3 py-2 text-sm has-checked:border-primary">
                          <input
                            type="radio"
                            name={`update-${part.part}`}
                            className="mt-0.5 size-4 shrink-0 accent-primary"
                            checked={take.includes(part.part) === (choice.value === "profile")}
                            onChange={() => setTake((now) => (choice.value === "profile" ? [...now.filter((entry) => entry !== part.part), part.part] : now.filter((entry) => entry !== part.part)))}
                          />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-label text-muted">{choice.label}</span>
                            <span className="break-words">{choice.text || "Nothing"}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ))}
                </div>
              )}
              <Button variant="secondary" size="sm" onClick={() => onUpdate(take.filter((part) => editedParts.some((entry) => entry.part === part)))}>
                Update from profile
              </Button>
            </div>
          )}
          <SectionOrderList
            rows={on.map((key) => ({
              key,
              name: sectionHeading(sections, key, nameOf(key)),
              usual: nameOf(key),
              inSidebar: isSidebar(key),
            }))}
            sidebar={sidebar}
            onMove={(keys) => onChange({ ...sections, order: withMoved(sections.order, keys) })}
            onRemove={(key) => onChange({ ...sections, off: [...sections.off, key] })}
            onRename={(key, title) => onChange(withHeading(sections, key, title))}
          />
          {(fresh.length > 0 || removed.length > 0) && (
            <div className="flex flex-col gap-1.5">
              <p className="text-label text-muted">Add from your profile</p>
              <ul className="flex flex-col gap-1.5">
                {[...fresh, ...removed].map((key) => (
                  <li key={key} className="flex items-center justify-between gap-2 rounded-control border border-dashed border-line-card py-1 pr-1.5 pl-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm">{nameOf(key)}</span>
                      <span className="text-xs text-muted">{fresh.includes(key) ? "Not on this resume yet" : "Removed from this resume"}</span>
                    </span>
                    <Button variant="text" size="sm" onClick={() => onAdd(key)}>
                      Add <span className="sr-only">{nameOf(key)}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {newParts.length > 0 && onNewOpen && (
            <div className="flex flex-col gap-1.5">
              <p className="text-label text-muted">Add something your profile doesn&apos;t have</p>
              <ul className="flex flex-wrap gap-1.5">
                {newParts.map((part) => (
                  <li key={part.key}>
                    <Button variant="secondary" size="sm" onClick={() => onNewOpen(part.key)}>
                      {part.label}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <EntrySkillsChoice checked={sections.entrySkills ?? entrySkills} onChange={(shown) => onChange({ ...sections, entrySkills: shown })} />
          {hasLinks && <LinksChoice value={sections.links} onChange={(links) => onChange({ ...sections, links })} />}
          {own && onFollowBase && (
            <Button variant="text" size="sm" className="self-start" onClick={onFollowBase}>
              Use the base resume&apos;s order
            </Button>
          )}
      </>
    );
  }
}

"use client";

import { Popover } from "radix-ui";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

import { DetailsPopover } from "./details-editor";
import styles from "./unit-frame.module.css";

/** The toolbar's buttons, here and on a unit's frame. */
export const toolButton = "rounded-[6px] px-[9px] py-[5px] text-on-inverse hover:bg-white/14 focus-visible:outline-on-inverse focus-visible:-outline-offset-2";
export const toolbarClassName = "gap-0.5 rounded-control bg-inverse p-[3px] font-sans text-xs leading-[1.2] font-medium whitespace-nowrap shadow-toolbar";

/**
 * A part of a tailored resume that isn't a unit of its text, in the preview
 * (E36-5): the header, or a sidebar's Contact block. Hovering it or giving it
 * keyboard focus highlights it and shows Edit, as on a unit; Edit opens its
 * form next to it.
 */
export function PartFrame({
  element: Element = "div",
  part,
  label,
  className,
  children,
  open,
  onOpenChange,
  editor,
}: {
  element?: "div" | "header";
  /** Which part it is, for `data-part`. */
  part: string;
  label: string;
  className?: string;
  children: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The form, drawn while it's open. */
  editor: ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Anchor asChild>
        <Element className={cn(className, styles.frame, open && styles.editing)} data-part={part} role="group" aria-label={label} tabIndex={0}>
          {/* Before the part's own links, so Tab from the part reaches Edit first; it's placed above the part either way. */}
          <div className={cn(styles.toolbar, toolbarClassName)}>
            <Popover.Trigger asChild>
              <button type="button" className={toolButton}>
                Edit
              </button>
            </Popover.Trigger>
          </div>
          {children}
        </Element>
      </Popover.Anchor>
      <DetailsPopover>{editor}</DetailsPopover>
    </Popover.Root>
  );
}

/**
 * A section of a tailored resume that takes entries, in the preview (E36-7):
 * pointing at its heading, or tabbing past its entries, shows "Add" at the
 * end of the heading's line, which opens the form for a new entry under it.
 * A unit's own toolbar takes over while the pointer is on that unit.
 */
export function SectionFrame({ name, children, open, onOpenChange, editor }: { name: string; children: ReactNode; open: boolean; onOpenChange: (open: boolean) => void; editor: ReactNode }) {
  return (
    <div className={cn(styles.sectionFrame, open && styles.sectionOpen)}>
      {children}
      <Popover.Root open={open} onOpenChange={onOpenChange}>
        <div className={cn(styles.sectionToolbar, toolbarClassName)}>
          <Popover.Trigger asChild>
            <button type="button" className={toolButton} aria-label={`Add to ${name}`}>
              Add
            </button>
          </Popover.Trigger>
        </div>
        <DetailsPopover align="end">{editor}</DetailsPopover>
      </Popover.Root>
    </div>
  );
}

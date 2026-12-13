"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

import { toolbarClassName, toolButton } from "../applications/[id]/part-frame";
import styles from "../applications/[id]/unit-frame.module.css";

/**
 * A part of the Base resume in the preview (E36-11). The Base resume is the
 * profile as a resume, so nothing is edited on it: pointing at a part, or
 * giving it keyboard focus, shows "Edit in profile", which opens the profile
 * editor where that part is written.
 */
export function ProfilePart({ element: Element = "div", part, label, href, className, children }: { element?: "div" | "header"; part: string; label: string; href: string; className?: string; children: ReactNode }) {
  return (
    <Element className={cn(className, styles.frame)} data-unit={part} role="group" aria-label={label} tabIndex={0}>
      {/* Before the part's own links, so Tab from the part reaches it first; it's placed above the part either way. */}
      <div className={cn(styles.toolbar, toolbarClassName)}>
        <Link href={href} className={toolButton}>
          Edit in profile <span className="sr-only">: {label}</span>
        </Link>
      </div>
      {children}
    </Element>
  );
}

import { Fragment, type CSSProperties, type ReactNode } from "react";

import type { PaperSize } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { hasRightToLeft, type TextDirection } from "@/lib/document-language";
import { CONTACT_SEPARATOR, type ContactItem } from "@/lib/resume-content";
import { EDGE_BAR, PAPER_SIZES, type ResolvedTheme } from "@/lib/themes";

import styles from "./document.module.css";

/** The theme's numbers as the custom properties document.module.css reads. */
function themeStyle(theme: ResolvedTheme, paper: PaperSize): CSSProperties {
  const { density, heading, name } = theme;
  return {
    "--page-height": PAPER_SIZES[paper].pageHeight,
    "--paper-width": PAPER_SIZES[paper].widthMm,
    "--paper-height": PAPER_SIZES[paper].heightMm,
    "--pad-y": density.paddingY,
    "--pad-x": density.paddingX,
    "--gap": density.gap,
    "--item-gap": density.itemGap,
    "--font-size": density.fontSize,
    "--line-height": density.lineHeight,
    "--head-font": theme.headFamily,
    "--body-font": theme.bodyFamily,
    "--accent": theme.accent,
    "--name-size": name.size,
    "--name-weight": name.weight,
    "--heading-size": heading.size,
    "--heading-weight": heading.weight,
    "--heading-transform": heading.uppercase ? "uppercase" : "none",
    "--heading-tracking": heading.tracking,
    "--heading-rule": heading.rule ? 1 : 0,
    "--heading-padding": heading.padding,
    "--sidebar-width": theme.sidebar.width,
    "--sidebar-gap": theme.sidebar.gap,
    ...(theme.banner && { "--on-accent": theme.onAccent }),
    ...(theme.highlight && { "--highlight": theme.highlight }),
    // Readable on colour (E35-7): a darker grey on a coloured page, a glow the name reads on, and panel titles that read on the panel.
    ...(theme.muted && { "--doc-muted": theme.muted }),
    ...(theme.ornaments.glow && theme.glowColor && { "--glow": theme.glowColor }),
    ...(theme.darkSidebar && { "--panel-accent": theme.panelAccent }),
    // What a bleed theme paints on every sheet (E35-1); the preview's sheets read these too.
    ...(theme.sheetBackground && { "--sheet-bg": theme.sheetBackground }),
    // The text leaves room for the bar at the start of the line.
    ...(theme.ornaments.edgeBar && { "--pad-start": theme.paddingStart, "--bar-width": EDGE_BAR.width, "--bar-inset": EDGE_BAR.inset }),
  } as CSSProperties;
}

/** The theme's structure as classes on the page: layout, header, dates and section titles. */
function themeClasses(theme: ResolvedTheme) {
  return cn(
    theme.split && styles.split,
    theme.sidebarEnd && styles.sidebarEnd,
    theme.tintedSidebar && styles.tintedSidebar,
    theme.darkSidebar && styles.darkSidebar,
    theme.sideHeadings && styles.sideHeadings,
    theme.centered && styles.centered,
    theme.banner && styles.banner,
    theme.timeline && styles.timeline,
    theme.heading.marker === "bar" && styles.headingBar,
    theme.heading.marker === "band" && styles.headingBand,
    theme.heading.marker === "bold" && styles.headingBold,
    theme.bleed && styles.bleed,
    theme.ornaments.edgeBar && styles.edgeBar,
  );
}

/**
 * One white page of a document at the theme's size and spacing. Needs a `--u`
 * from its container: the preview's scale or the print route's paper width.
 * Right-to-left documents mirror the whole layout, sidebar included.
 */
export function DocumentPage({
  theme,
  paper,
  lang,
  dir,
  className,
  label,
  children,
}: {
  theme: ResolvedTheme;
  paper: PaperSize;
  /** The document's language tag, e.g. "fa"; picks Chinese, Japanese or Korean glyphs. */
  lang?: string;
  dir: TextDirection;
  className?: string;
  /** Accessible name, e.g. "Resume" or "Cover letter". */
  label: string;
  children: ReactNode;
}) {
  return (
    <article
      aria-label={label}
      lang={lang}
      dir={dir}
      className={cn(styles.page, themeClasses(theme), className)}
      style={themeStyle(theme, paper)}
    >
      {/* Printed on every sheet behind the text: the page colour and the edge bar (E35-1). */}
      {theme.bleed && <div aria-hidden className={styles.sheetLayer} />}
      {children}
    </article>
  );
}

/**
 * Draws one unit of a tailored document (APP-4): the element that holds it,
 * with the class the document gives it. `head` is a role's or degree's title
 * line, which isn't the unit's text; `children` shows the text. The preview
 * passes its own renderer, which adds the unit's toolbar and editor (E8-3);
 * printing uses `plainUnit`.
 */
export type UnitRenderer = (unit: { id: string; className?: string; head?: ReactNode; children: ReactNode }) => ReactNode;

/** A unit as printed: a block with its id in `data-unit`. */
export const plainUnit: UnitRenderer = ({ id, className, head, children }) => (
  <div className={className} data-unit={id}>
    {head}
    {children}
  </div>
);

/**
 * Draws a part of a resume that isn't a unit of its text (E36-5): the header,
 * with the name, the headline and, in one column, the contact details, and
 * the Contact block a sidebar starts with. The preview passes its own
 * renderer, which adds Edit; printing uses `plainPart`.
 */
export type PartRenderer = (part: { id: "header" | "contact"; className?: string; children: ReactNode }) => ReactNode;

/** A part as printed: the header in its element, the Contact block as it is. */
export const plainPart: PartRenderer = ({ id, className, children }) => (id === "header" ? <header className={className}>{children}</header> : children);

/**
 * Draws a section of a resume, its heading and its entries (E36-7). The
 * preview passes its own renderer, which adds "Add" to the sections that
 * take entries; printing draws the section as it is.
 */
export type SectionRenderer = (section: { key: string; children: ReactNode }) => ReactNode;

/** A section as printed. */
export const plainSection: SectionRenderer = ({ children }) => children;

/** A section with a themed title. */
export function DocumentSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

/**
 * A contact detail, kept left to right when it has no right-to-left letters
 * (email, phone, web address), so it reads right inside a Persian document.
 */
export function Contact({ children }: { children: string }) {
  return <bdi dir={hasRightToLeft(children) ? undefined : "ltr"}>{children}</bdi>;
}

/**
 * A contact detail, as a link when it opens something (#369): an email or
 * web address, whose address is the text, or a link shown as what it's
 * called (E36-2).
 */
export function ContactDetail({ item }: { item: ContactItem }) {
  return item.href ? (
    <a href={item.href} target="_blank" rel="noreferrer" className={styles.contactLink}>
      <Contact>{item.text}</Contact>
    </a>
  ) : (
    <Contact>{item.text}</Contact>
  );
}

/** Contact details on one line, separated by "  ·  ". */
export function ContactLine({ items }: { items: ContactItem[] }) {
  return (
    <p className={styles.contactLine}>
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && CONTACT_SEPARATOR}
          <ContactDetail item={item} />
        </Fragment>
      ))}
    </p>
  );
}

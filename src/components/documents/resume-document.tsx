import { Fragment, type CSSProperties, type ReactNode } from "react";

import { CitationText } from "@/components/citation";
import { LanguageStyle, PhotoPosition, PhotoShape, type PaperSize, type ThemeLayout } from "@/generated/prisma/enums";
import { cn } from "@/lib/cn";
import { documentLabels } from "@/lib/document-labels";
import { documentLanguage } from "@/lib/document-language";
import type { ProfileData } from "@/lib/profile";
import { resumeContent, type ResumeContent, type ResumeOptions, type ResumeRole } from "@/lib/resume-content";
import { customKey, DEFAULT_SECTION_LAYOUT, inSidebar, linksAs, sectionHeading, type SectionLayout, shownSections } from "@/lib/resume-sections";
import { skillLine } from "@/lib/skill-groups";
import { largeNameSize, PAGE_WIDTH, photoSize, resolveTheme, type ThemeData } from "@/lib/themes";

import { Contact, ContactDetail, ContactLine, DocumentPage, DocumentSection, plainPart, plainSection, plainUnit, type PartRenderer, type SectionRenderer, type UnitRenderer } from "./document-page";
import styles from "./document.module.css";

type ResumeDocumentProps = ResumeOptions & {
  theme: ThemeData;
  profile: ProfileData;
  paper: PaperSize;
  /** Overrides the theme's layout, e.g. a tailored resume in a single column. */
  layout?: ThemeLayout;
  /** The sections' order and which are off (#297); without it, the order resumes have always had. */
  sections?: SectionLayout;
  /** The language it's written in (SET-7), for its headings too; without one, it's read from the text and the headings are English. */
  language?: string | null;
  /** Draws each tailored part; the preview's adds editing (E8-3). */
  renderUnit?: UnitRenderer;
  /** Draws the header and a sidebar's Contact block; the preview's adds editing (E36-5). */
  renderPart?: PartRenderer;
  /** Draws each section; the preview's adds "Add" (E36-7). */
  renderSection?: SectionRenderer;
  /** How far the spacing and type are squeezed to fit one page (public issue 69); 0 for the theme as it is. */
  fit?: number;
};

/** Enough of a resume's own words to tell its script and direction. */
const sampleText = (content: ResumeContent) =>
  [
    content.name,
    content.headline,
    content.summary,
    ...[...content.experience, ...content.volunteering].flatMap((role) => [role.role, ...role.bullets]),
    ...content.projects.flatMap((project) => [project.name, ...project.bullets]),
    ...content.customSections.flatMap((section) => section.items.flatMap((item) => [item.title, ...item.bullets])),
  ].join(" ");

/**
 * A resume (RES-1, RES-6, APP-4), the same markup for the preview and the
 * PDF. The base resume passes the profile alone; a tailored resume also
 * passes its units, which replace the profile's text.
 *
 * Sections without content are left out. Each tailored part is drawn by
 * `renderUnit` with its unit id, for editing it in place (E8-3).
 */
export function ResumeDocument({ theme, profile, paper, layout, sections = DEFAULT_SECTION_LAYOUT, language, renderUnit = plainUnit, renderPart = plainPart, renderSection = plainSection, fit = 0, ...options }: ResumeDocumentProps) {
  const resolved = resolveTheme(theme, layout, fit);
  const labels = documentLabels(language);
  // The resume's own choice for its links (E36-2): what each is called, or its address.
  // Each entry's skills too (E36-3): what this resume says, or else Settings → Documents.
  // And which of an entry's skills its line shows (E36-6).
  const content = resumeContent(profile, { ...options, links: linksAs(sections), entrySkills: sections.entrySkills ?? options.entrySkills, skillsOf: sections.skillsOf }, labels);
  const { lang, dir } = documentLanguage(language, sampleText(content));
  const { shape, position, large } = resolved.photo;
  const { ornaments } = resolved;
  // A vertical word in the margin (E35-4): the theme's own, or what the document is called in its
  // language. Left out where a line can't be set on its side: right-to-left, Chinese, Japanese, Korean.
  const word = ornaments.verticalWord && dir === "ltr" && !/^(zh|ja|ko)\b/.test(lang ?? "") ? ornaments.word || labels.resume : "";
  // The headline in handwriting sits above the name (E35-4); in the text it still follows it.
  const scriptHeadline = ornaments.scriptHeadline && Boolean(content.headline);
  const photoBox = (place: "header" | "sidebar") => photoSize(shape, place, large, resolved.sidebar.width);
  const photo = (place: "header" | "sidebar", className?: string) =>
    content.photo && <ResumePhoto key="photo" src={content.photo} name={content.name} shape={shape} box={photoBox(place)} large={large} className={className} />;
  // A role, paid or volunteering (#294).
  const role = (entry: ResumeRole) => (
    <Fragment key={entry.id}>
      {renderUnit({
        id: `experience:${entry.id}`,
        className: styles.entry,
        head: <EntryHead title={entry.role} at={entry.company} dates={entry.dates} timeline={resolved.timeline} />,
        children: (
          <>
            {entry.descriptor && <p className={styles.descriptor}>{entry.descriptor}</p>}
            {entry.bullets.length > 0 && (
              <ul className={styles.bullets}>
                {entry.bullets.map((bullet, index) => (
                  <li key={index}>
                    <CitationText text={bullet} />
                  </li>
                ))}
              </ul>
            )}
            {entry.skills.length > 0 && (
              <p className={styles.entrySkills}>
                <span className={styles.accent}>{`${labels.skills} · `}</span>
                {entry.skills.join(", ")}
              </p>
            )}
          </>
        ),
      })}
    </Fragment>
  );

  // What the sidebar starts with, in a sidebar layout: these don't move.
  const sidebarTop = [
    position === PhotoPosition.SIDEBAR && photo("sidebar"),
    resolved.split && content.contacts.length > 0 && (
      <Fragment key="contact">
        {renderPart({
          id: "contact",
          children: (
            <DocumentSection title={labels.contact}>
              <ul className={styles.contactList}>
                {content.contacts.map((item, index) => (
                  <li key={index}>
                    <ContactDetail item={item} />
                  </li>
                ))}
              </ul>
            </DocumentSection>
          ),
        })}
      </Fragment>
    ),
  ].filter(Boolean);

  const drawn: Record<string, ReactNode> = {
    summary: content.summary && (
      <DocumentSection key="summary" title={sectionHeading(sections, "summary", labels.profile)}>
        {renderUnit({ id: "summary", children: <p className={styles.summary}>{content.summary}</p> })}
      </DocumentSection>
    ),
    experience: content.experience.length > 0 && (
      <DocumentSection key="experience" title={sectionHeading(sections, "experience", labels.experience)}>
        {content.experience.map(role)}
      </DocumentSection>
    ),
    volunteering: content.volunteering.length > 0 && (
      <DocumentSection key="volunteering" title={sectionHeading(sections, "volunteering", labels.volunteering)}>
        {content.volunteering.map(role)}
      </DocumentSection>
    ),
    projects: content.projects.length > 0 && (
      <DocumentSection key="projects" title={sectionHeading(sections, "projects", labels.projects)}>
        {content.projects.map((project) => (
          <Fragment key={project.id}>
            {renderUnit({
              id: `project:${project.id}`,
              className: styles.entry,
              head: (
                <EntryHead
                  title={project.name}
                  at={project.link && <DocumentLink link={project.link} href={project.href} />}
                  dates={project.dates}
                  timeline={resolved.timeline}
                />
              ),
              children: (
                <>
                  {project.bullets.length > 0 && (
                    <ul className={styles.bullets}>
                      {project.bullets.map((bullet, index) => (
                        <li key={index}>
                          <CitationText text={bullet} />
                        </li>
                      ))}
                    </ul>
                  )}
                  {project.skills.length > 0 && (
                    <p className={styles.entrySkills}>
                      <span className={styles.accent}>{`${labels.skills} · `}</span>
                      {project.skills.join(", ")}
                    </p>
                  )}
                </>
              ),
            })}
          </Fragment>
        ))}
      </DocumentSection>
    ),
    education: content.education.length > 0 && (
      <DocumentSection key="education" title={sectionHeading(sections, "education", labels.education)}>
        {content.education.map((entry) => (
          <Fragment key={entry.id}>
            {renderUnit({
              id: `education:${entry.id}`,
              className: styles.entry,
              head: <EntryHead title={entry.degree} at={entry.school} dates={entry.dates} timeline={resolved.timeline} />,
              children: entry.notes && <p className={styles.muted}>{entry.notes}</p>,
            })}
          </Fragment>
        ))}
      </DocumentSection>
    ),
    certifications: content.certifications.length > 0 && (
      <DocumentSection key="certifications" title={sectionHeading(sections, "certifications", labels.certifications)}>
        {content.certifications.map((entry) => (
          <Fragment key={entry.id}>
            {renderUnit({
              id: `certification:${entry.id}`,
              className: styles.entry,
              head: <EntryHead title={entry.name} at={entry.issuer} dates={entry.date} timeline={resolved.timeline} />,
              children: (entry.details.length > 0 || entry.link) && (
                <p className={styles.muted}>
                  {[...entry.details, ...(entry.link ? [<DocumentLink key="link" link={entry.link} href={entry.href} />] : [])].map((part, index) => (
                    <Fragment key={index}>
                      {index > 0 && " · "}
                      {part}
                    </Fragment>
                  ))}
                </p>
              ),
            })}
          </Fragment>
        ))}
      </DocumentSection>
    ),
    publications: content.publications.length > 0 && (
      <DocumentSection key="publications" title={sectionHeading(sections, "publications", labels.publications)}>
        {content.publications.map((entry) => (
          <Fragment key={entry.id}>
            {renderUnit({
              id: `publication:${entry.id}`,
              className: styles.publication,
              children: (
                <p>
                  <CitationText text={entry.citation} />
                  {entry.link && (
                    <>
                      {" "}
                      <DocumentLink link={entry.link} href={entry.href} />
                    </>
                  )}
                </p>
              ),
            })}
          </Fragment>
        ))}
      </DocumentSection>
    ),
    references: content.references.length > 0 && (
      <DocumentSection key="references" title={sectionHeading(sections, "references", labels.references)}>
        <div className={styles.references}>
          {content.references.map((reference) => (
            <div key={reference.id}>
              <p className={styles.entryTitle}>{reference.name}</p>
              {reference.role && <p className={styles.muted}>{reference.role}</p>}
              {reference.contact && <p>{reference.contact}</p>}
            </div>
          ))}
        </div>
      </DocumentSection>
    ),
    skills: content.skills && (
      <DocumentSection key="skills" title={sectionHeading(sections, "skills", labels.skills)}>
        {renderUnit({ id: "skills", children: <SkillLines text={content.skills} /> })}
      </DocumentSection>
    ),
    languages: content.languages && (
      <DocumentSection key="languages" title={sectionHeading(sections, "languages", labels.languages)}>
        {renderUnit({ id: "languages", children: <LanguageLevels style={resolved.languageStyle} levels={content.languageLevels} text={content.languages} /> })}
      </DocumentSection>
    ),
  };

  for (const section of content.customSections) {
    const key = customKey(section.id);
    drawn[key] = (
      <DocumentSection key={key} title={sectionHeading(sections, key, section.title)}>
        <CustomSectionItems section={section} timeline={resolved.timeline} renderUnit={renderUnit} />
      </DocumentSection>
    );
  }

  const order = shownSections(sections, Object.keys(drawn).filter((key) => drawn[key]));
  const isSidebar = (key: string) => inSidebar(key, profile.customSections);
  /** A section as whoever draws sections has it: as it is when printed. */
  const section = (key: string) => <Fragment key={key}>{renderSection({ key, children: drawn[key] })}</Fragment>;
  const sidebar = [...sidebarTop, ...order.filter(isSidebar).map(section)];
  const main = order.filter((key) => !isSidebar(key)).map(section);

  // Reading order matches what you see: the sidebar comes first in sidebar
  // layouts (and keeps its column even when empty) unless it's at the end of
  // the line. A single column simply follows the order.
  const columns = !resolved.split
    ? [[...sidebarTop, ...order.map(section)]].filter((column) => column.length > 0)
    : resolved.sidebarEnd
      ? [main, sidebar]
      : [sidebar, main];
  // A tinted or dark sidebar is drawn as a panel, unless there's nothing in it.
  const panel = (resolved.tintedSidebar || resolved.darkSidebar) && sidebar.length > 0 ? sidebar : null;

  // A photo beside the name puts the name, headline and contacts in a block of their own.
  const beside = content.photo && (position === PhotoPosition.HEADER_START || position === PhotoPosition.HEADER_END);
  // A large name (E35-3) is as big as its longest word lets it be in the room it has, a word per line for up to three words.
  const largeName = resolved.nameStyle.large;
  const nameRoom = PAGE_WIDTH - resolved.paddingStart - resolved.density.paddingX - (beside ? photoBox("header").width + HEADER_GAP : 0);
  const title = (
    <>
      <h1
        className={cn(styles.name, largeName && styles.nameLarge, largeName && resolved.nameStyle.uppercase && styles.nameCaps, largeName && content.name.trim().split(/\s+/).length <= 3 && styles.nameStacked)}
        style={largeName ? ({ "--name-size": largeNameSize(content.name, nameRoom, resolved.nameStyle.uppercase), "--name-weight": 800 } as CSSProperties) : undefined}
      >
        {content.name}
      </h1>
      {content.headline && <p className={styles.headline}>{content.headline}</p>}
      {!resolved.split && content.contacts.length > 0 && <ContactLine items={content.contacts} />}
    </>
  );
  return (
    <DocumentPage theme={resolved} paper={paper} lang={lang} dir={dir} label="Resume" className={cn(ornaments.quoteMark && styles.quoteMark, scriptHeadline && styles.scriptHeadline)}>
      {renderPart({
        id: "header",
        className: cn(styles.header, beside && styles.headerWithPhoto),
        children: (
          <>
            {position === PhotoPosition.ABOVE_NAME && photo("header", styles.photoAbove)}
            {position === PhotoPosition.HEADER_START && photo("header")}
            {beside ? <div className={styles.headerText}>{title}</div> : title}
            {position === PhotoPosition.HEADER_END && photo("header")}
          </>
        ),
      })}
      <div className={styles.columns}>
        {columns.map((column, index) => (
          <div key={index} className={cn(styles.column, column === panel && styles.sidebarPanel)}>
            {column}
          </div>
        ))}
      </div>
      {/*
        Ornaments on the first sheet (E35-4), behind the text: a box the size of that sheet, so the printer
        keeps them on it. Last, so the word is read last; screen readers have the page's own name already.
      */}
      {(ornaments.glow || word) && (
        <div aria-hidden className={styles.firstSheet}>
          {ornaments.glow && <div className={styles.glow} />}
          {word && <p className={styles.verticalWord}>{word}</p>}
        </div>
      )}
    </DocumentPage>
  );
}

/** The gap between a photo and the name beside it, in page units (document.module.css, .headerWithPhoto). */
const HEADER_GAP = 20;

const SHAPE_CLASSES: Record<PhotoShape, string | undefined> = {
  [PhotoShape.CIRCLE]: styles.photoCircle,
  [PhotoShape.ROUNDED]: styles.photoRounded,
  [PhotoShape.SQUARE]: undefined,
  [PhotoShape.PORTRAIT]: undefined,
  [PhotoShape.ROUNDED_PORTRAIT]: styles.photoRounded,
  [PhotoShape.ARCH]: styles.photoArch,
  [PhotoShape.DISC]: styles.photoCircle,
};

/** The profile photo (#224) in the theme's shape, at its size in the header or the sidebar; on a disc of the highlight when the shape asks for one (E35-3). */
function ResumePhoto({ src, name, shape, box, large, className }: { src: string; name: string; shape: PhotoShape; box: { width: number; height: number }; large: boolean; className?: string }) {
  const size = { "--photo-width": box.width, "--photo-height": box.height } as CSSProperties;
  const disc = shape === PhotoShape.DISC;
  const image = (
    // A data URL drawn as it is, in the preview and in the PDF: there's nothing for next/image to optimise.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={name} className={cn(styles.photo, SHAPE_CLASSES[shape], large && styles.photoLarge, !disc && className)} style={size} />
  );
  return disc ? (
    <span className={cn(styles.photoDisc, className)} style={size}>
      {image}
    </span>
  ) : (
    image
  );
}

/** "Sep 2015 – May 2018" that, in a narrow column, only wraps after the dash. */
const breakAfterDash = (dates: string) =>
  dates
    .split(" – ")
    .map((part) => part.replaceAll(" ", " "))
    .join(" – ");

/**
 * "Senior Product Designer, Northwind Logistics" with the dates at the end of
 * the line, or before it in a timeline column (the dates come first then, so
 * they float into the column next to the title).
 */
function EntryHead({ title, at, dates, timeline }: { title: string; at: ReactNode; dates: string; timeline: boolean }) {
  const datesSpan = dates && <span className={styles.dates}>{timeline ? breakAfterDash(dates) : dates}</span>;
  return (
    <div className={styles.entryHead}>
      {timeline && datesSpan}
      <p>
        <span className={styles.entryTitle}>{title}</span>
        {at && (
          <>
            {title && ", "}
            {at}
          </>
        )}
      </p>
      {!timeline && datesSpan}
    </div>
  );
}

/** A custom section's items in its format (#298). */
function CustomSectionItems({ section, timeline, renderUnit }: { section: ResumeContent["customSections"][number]; timeline: boolean; renderUnit: UnitRenderer }) {
  if (section.format === "INLINE") {
    return renderUnit({ id: `custom-inline:${section.id}`, children: <p>{section.items.map((item) => item.title).join(" · ")}</p> });
  }
  return section.items.map((item) => (
    <Fragment key={item.id}>
      {section.format === "LINES"
        ? renderUnit({
            id: `custom-line:${item.id}`,
            className: styles.publication,
            children: (
              <p>
                <CitationText text={item.title} />
                {item.link && (
                  <>
                    {" "}
                    <DocumentLink link={item.link} href={item.href} />
                  </>
                )}
              </p>
            ),
          })
        : renderUnit({
            id: `custom-entry:${item.id}`,
            className: styles.entry,
            head: <EntryHead title={item.title} at={item.subtitle} dates={item.dates} timeline={timeline} />,
            children: (
              <>
                {item.bullets.length > 0 && (
                  <ul className={styles.bullets}>
                    {item.bullets.map((bullet, index) => (
                      <li key={index}>{bullet}</li>
                    ))}
                  </ul>
                )}
                {item.link && (
                  <p className={styles.muted}>
                    <DocumentLink link={item.link} href={item.href} />
                  </p>
                )}
              </>
            ),
          })}
    </Fragment>
  ));
}

/** A publication's, certification's or custom item's link: clickable in the PDF when it's a web address. */
function DocumentLink({ link, href }: { link: string; href: string | null }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={styles.link}>
      <Contact>{link}</Contact>
    </a>
  ) : (
    <span className={styles.link}>
      <Contact>{link}</Contact>
    </span>
  );
}

/**
 * The Languages section (E35-5): one line of words, or a row per language
 * with its level as five dots, a mark on a line, or in a small table. The
 * level stays in words in every style, for readers and parsers alike. A
 * line written by hand on a tailored resume has no levels to draw, and is
 * shown as it is.
 */
function LanguageLevels({ style, levels, text }: { style: LanguageStyle; levels: ResumeContent["languageLevels"]; text: string }) {
  if (style === LanguageStyle.WORDS || levels.length === 0) return <p>{text}</p>;
  return (
    <ul className={cn(styles.languageLevels, style === LanguageStyle.TABLE && styles.languageTable)}>
      {levels.map((language) => (
        <li key={language.name} className={styles.languageRow}>
          <span className={styles.languageName}>{language.name}</span>
          <span className={styles.languageLevel}>{language.level}</span>
          {style === LanguageStyle.DOTS && (
            <span aria-hidden className={styles.dots}>
              {[1, 2, 3, 4, 5].map((step) => (
                <i key={step} className={step <= language.share ? styles.dotOn : undefined} />
              ))}
            </span>
          )}
          {style === LanguageStyle.LINE && <span aria-hidden className={styles.levelLine} style={{ "--share": language.share } as CSSProperties} />}
        </li>
      ))}
    </ul>
  );
}

/** The Skills section: a line per group, led by the group's name (#280). */
function SkillLines({ text }: { text: string }) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const { label, text: skills } = skillLine(line);
      return (
        <p key={index} className={styles.skillLine}>
          {label && <strong className={styles.skillLabel}>{label}: </strong>}
          {skills}
        </p>
      );
    });
}

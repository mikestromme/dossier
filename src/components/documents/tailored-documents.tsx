import type { DateFormat, PaperSize, Tone } from "@/generated/prisma/enums";
import type { DocumentData } from "@/lib/application-documents";
import type { ProfileData } from "@/lib/profile";
import type { SectionLayout } from "@/lib/resume-sections";
import { leftOutOf } from "@/lib/letter-frame";
import { withoutSidebar } from "@/lib/themes";

import { CoverLetterDocument } from "./cover-letter-document";
import type { PartRenderer, SectionRenderer, UnitRenderer } from "./document-page";
import { ResumeDocument } from "./resume-document";

// An application's tailored documents, drawn the same way on its page and
// for its PDFs (E8-8); only the page passes a unit renderer.

export function TailoredResume({
  resume,
  profile,
  paper,
  followThemeLayout,
  showPhoto,
  language,
  includeReferences,
  entrySkills,
  sections,
  renderUnit,
  renderPart,
  renderSection,
}: {
  resume: DocumentData;
  profile: ProfileData;
  paper: PaperSize;
  /** The theme's own layout, sidebar included; otherwise its sidebar folds into a single column (APP-4). */
  followThemeLayout: boolean;
  /** The application's Photo switch (#224); null follows the profile. */
  showPhoto: boolean | null;
  language: string;
  includeReferences: boolean;
  /** Settings → "Show each entry's skills" (E36-3), unless its sections say otherwise. */
  entrySkills: boolean;
  /** Its sections' order and which are off (#297). */
  sections: SectionLayout;
  renderUnit?: UnitRenderer;
  /** The header and a sidebar's Contact block, which the page makes editable (E36-5). */
  renderPart?: PartRenderer;
  /** Each section, which the page gives an "Add" (E36-7). */
  renderSection?: SectionRenderer;
}) {
  return (
    <ResumeDocument
      theme={resume.theme}
      profile={profile}
      paper={paper}
      units={resume.units}
      layout={followThemeLayout ? undefined : withoutSidebar(resume.theme.layout)}
      showPhoto={showPhoto}
      language={language}
      includeReferences={includeReferences}
      entrySkills={entrySkills}
      sections={sections}
      renderUnit={renderUnit}
      renderPart={renderPart}
      renderSection={renderSection}
    />
  );
}

export function TailoredLetter({
  letter,
  profile,
  paper,
  company,
  location,
  tone,
  date,
  dateFormat,
  language,
  renderUnit,
}: {
  letter: DocumentData;
  profile: ProfileData;
  paper: PaperSize;
  company: string;
  location: string;
  tone: Tone;
  date: Date;
  dateFormat: DateFormat;
  language: string;
  renderUnit?: UnitRenderer;
}) {
  return (
    <CoverLetterDocument
      theme={letter.theme}
      paper={paper}
      basics={profile.basics}
      units={letter.units}
      company={company}
      location={location}
      tone={tone}
      date={date}
      dateFormat={dateFormat}
      language={language}
      renderUnit={renderUnit}
      leftOut={leftOutOf(letter.trimmed)}
    />
  );
}

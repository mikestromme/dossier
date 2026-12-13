import type { Tone } from "@/generated/prisma/enums";
import { changedGuidance, guidanceFor, type GuidanceSetting } from "@/lib/ai/guidance";
import { TONES } from "@/lib/tones";

// How the user wants their resume and cover letter written, for an app that
// writes them with its own instructions (E39-5, plan P8). Claude gets what
// Dossier's own prompts for the two carry as guidance: the text from
// Settings → Prompts where the user changed it, else Dossier's own, with the
// pieces the two prompts share. The formats and the rule against inventing
// aren't here: the tools' own descriptions and checks hold those.

export function howToWrite(setting: GuidanceSetting | null | undefined, tone: Tone) {
  const changed = changedGuidance(setting);
  return {
    about:
      "How the user wants their resume and cover letter written. Follow it in what you save with save_application and update_application. " +
      "It never changes what the tools ask for, or the rule to use only facts from the profile.",
    resume: guidanceFor("tailor-resume", changed),
    coverLetter: guidanceFor("write-cover-letter", changed),
    whatACoverLetterIsFor: guidanceFor("letter-approach", changed),
    tone: `${TONES[tone].label}. ${guidanceFor(`tone:${tone}`, changed)}`,
    style: guidanceFor("house-style", changed),
  };
}

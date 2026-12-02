import type { ChatMessage } from "@/lib/ai/types";
import { checkFix, checkLevel, evidenceStrength, quoteInResume, readabilityChecks } from "./checks";
import {
  MAX_TERMS,
  fingerprint,
  scoreParts,
  type Requirement,
  type RequirementResult,
  type ResumeMatch,
  type TermResult,
} from "./content";
import { checkYourselfLines, requirementsFromPosting, toRequirements } from "./posting";
import {
  POSTING_SYSTEM,
  SCORE_SYSTEM,
  parsePostingReply,
  parseScoreReply,
  postingMessages,
  scoreMessages,
  type RawRating,
} from "./prompts";
import type { Skill } from "./skills";
import { findTerm, normalizeTerm } from "./synonyms";

// Scores one resume against one posting. No database and no user here: the app (build.ts) and
// the eval script (scripts/resume-eval.mts) both call it, each with their own way to reach the
// models. Two model calls at most, the score call retried once; the rest is plain code.

export type MatchStep = "matchPosting" | "matchScore";
export type Generate = (
  step: MatchStep,
  input: { system: string; messages: ChatMessage[] },
) => Promise<{ text: string; model: string }>;

export type MatchInput = {
  title: string;
  company: string | null;
  posting: string;
  resume: string;
  // False for pasted text, whose layout can't be checked.
  fromFile: boolean;
  source: "profile" | "tailored";
  tailoredText: string;
  previousTotal: number | null;
};

export class MatchError extends Error {}


export async function runMatch(
  input: MatchInput,
  deps: {
    generate: Generate;
    // Lightcast's skills in a text, when it's set up; null when not (or when it fails).
    extractSkills?: (text: string) => Promise<Skill[] | null>;
    now?: () => Date;
  },
): Promise<ResumeMatch> {
  const posting = input.posting.trim();
  const resume = input.resume.trim();
  if (!posting) throw new MatchError("Add the job posting first: the score reads its qualifications.");
  if (!resume) throw new MatchError("Add your resume first.");

  let requirements: Requirement[] = requirementsFromPosting(posting);
  const needRequirements = !requirements.some((r) => r.kind === "minimum");

  // Lightcast, when set up: the posting's skills, each found in the resume by Lightcast's own
  // read of it or by its words. Both reads must work, or the posting's own words are used.
  const [postingSkills, resumeSkills] = deps.extractSkills
    ? await Promise.all([
        deps.extractSkills(posting).catch(() => null),
        deps.extractSkills(resume).catch(() => null),
      ])
    : [null, null];
  const skills = postingSkills?.length && resumeSkills ? postingSkills.slice(0, MAX_TERMS) : null;
  let terms: string[] = skills ? skills.map((s) => s.name) : [];

  // The posting read: key terms (unless Lightcast gave them), and the qualifications when the
  // posting has no headings for them.
  if (needRequirements || terms.length === 0) {
    const reply = await deps.generate("matchPosting", {
      system: POSTING_SYSTEM,
      messages: postingMessages({ title: input.title, posting, needRequirements }),
    });
    const read = parsePostingReply(reply.text);
    if (terms.length === 0) {
      // Only terms the posting really uses.
      const text = normalizeTerm(posting);
      terms = read.terms.filter((t) => text.includes(normalizeTerm(t)));
    }
    if (needRequirements) {
      requirements = [
        ...toRequirements(read.minimum, "minimum", true),
        ...toRequirements(read.preferred, "preferred", true),
      ];
    }
  }
  if (!requirements.some((r) => r.kind === "minimum")) {
    throw new MatchError(
      "We couldn't find the qualifications in this posting. Check the full posting is saved on the Overview tab.",
    );
  }

  const seen = new Set<string>();
  const termResults: TermResult[] = terms
    .filter((t) => {
      const k = normalizeTerm(t);
      return !seen.has(k) && seen.add(k);
    })
    .slice(0, MAX_TERMS)
    .map((term) => {
      const byWords = findTerm(term, resume);
      const id = skills?.find((s) => s.name === term)?.id;
      const byLightcast = Boolean(id && resumeSkills?.some((s) => s.id === id));
      return { term, found: byWords.found || byLightcast, via: byWords.via, line: "" };
    });
  const missing = termResults.filter((t) => !t.found).map((t) => t.term);

  // The score call, once more if it fails or skips qualifications.
  const ids = requirements.map((r) => r.id);
  const messages = scoreMessages({
    title: input.title,
    company: input.company,
    requirements,
    missingTerms: missing,
    resume,
  });
  let ratings = new Map<string, RawRating>();
  let lines = new Map<string, string>();
  let model = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const reply = await deps.generate("matchScore", { system: SCORE_SYSTEM, messages });
      model = reply.model;
      const parsed = parseScoreReply(reply.text, ids);
      if (parsed.ratings.size >= ratings.size) ({ ratings, lines } = parsed);
      if (ratings.size === ids.length) break;
    } catch (err) {
      if (attempt === 1 && ratings.size === 0) throw err;
    }
  }

  const results: RequirementResult[] = requirements.map((r) => {
    const raw = ratings.get(r.id);
    if (!raw) {
      return { ...r, level: 0, quote: "", fix: "", fixKind: "none", note: "Not rated this time. Rescore to try again." };
    }
    const checked = checkLevel(raw, resume);
    const fixKind =
      checked.level === 3 ? "none" : checked.level === 0 && raw.fixKind === "reword" ? "gap" : raw.fixKind;
    return {
      ...r,
      level: checked.level,
      quote: checked.quote,
      note: checked.note,
      fixKind,
      fix: fixKind === "none" ? "" : checkFix(raw.fix, resume),
    };
  });

  for (const t of termResults) {
    const line = lines.get(t.term.toLowerCase()) ?? "";
    if (!t.found && line && quoteInResume(line, resume)) t.line = line;
  }

  const evidence = evidenceStrength(results);
  const readability = readabilityChecks(resume, input.fromFile);
  const { parts, total } = scoreParts({ requirements: results, terms: termResults, evidence, readability });

  return {
    version: 1,
    scoredAt: (deps.now?.() ?? new Date()).toISOString(),
    model,
    basis: { resume: fingerprint(resume), posting: fingerprint(posting), source: input.source },
    tailoredText: input.tailoredText,
    requirements: results,
    terms: termResults,
    termSource: skills ? "lightcast" : "posting",
    evidence,
    readability,
    checkYourself: checkYourselfLines(posting, requirements.map((r) => r.text)),
    parts,
    total,
    previousTotal: input.previousTotal,
  };
}

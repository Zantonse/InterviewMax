import type { ChatMessage } from "@/lib/ai/types";
import { extractJson } from "@/lib/stories/prompts";
import {
  MAX_REQUIREMENTS,
  MAX_TERMS,
  type FixKind,
  type MatchLevel,
  type Requirement,
} from "./content";
import { NUMBER_SLOT } from "./checks";

// The two model calls in Resume match.
// matchPosting reads the posting once: its key terms, and its qualifications when the posting has
// no headings for them. matchScore rates each qualification against the resume with a quoted
// line and a fix. Everything they return is checked in code (build.ts, checks.ts).

const MAX_POSTING = 9000;
const MAX_RESUME = 12000;

export const POSTING_SYSTEM = `You read job postings the way a recruiter sets up an ATS search. From the posting you are given, list:

1. terms: up to ${MAX_TERMS} key terms a recruiter would search resumes for: skills, methods, tools, domains and outcomes the job is measured on (for example "sales enablement", "win rate", "LMS", "SQL", "user research"). Copy each term exactly as the posting writes it. Short noun phrases of one to four words. Most important first. No soft words ("passionate", "team player"), no company or product names unless the job asks for experience with them.
2. minimum and preferred: only if asked below. The posting's qualifications, sorted into minimum (must have) and preferred (nice to have). Copy each one from the posting as written, one per item, up to ${MAX_REQUIREMENTS} each. Use responsibilities only when the posting lists no qualifications at all.

Reply with JSON only, no other text:
{"terms": ["…"], "minimum": ["…"], "preferred": ["…"]}`;

export function postingMessages(input: {
  title: string;
  posting: string;
  needRequirements: boolean;
}): ChatMessage[] {
  return [
    {
      role: "user",
      content: [
        `## The job: ${input.title}`,
        input.needRequirements
          ? "This posting has no clear qualifications headings: list its minimum and preferred qualifications too."
          : "The qualifications are already read: return empty minimum and preferred lists.",
        `## The posting\n${input.posting.trim().slice(0, MAX_POSTING)}`,
      ].join("\n\n"),
    },
  ];
}

export function parsePostingReply(text: string): {
  terms: string[];
  minimum: string[];
  preferred: string[];
} {
  const json = extractJson(text);
  if (!isRecord(json)) throw new Error("The posting read came back in an unexpected format.");
  return {
    terms: strings(json.terms).slice(0, MAX_TERMS),
    minimum: strings(json.minimum).slice(0, MAX_REQUIREMENTS),
    preferred: strings(json.preferred).slice(0, MAX_REQUIREMENTS),
  };
}

export const SCORE_SYSTEM = `You are an experienced technical recruiter screening a resume against one job's qualifications, the way you would in an ATS before deciding who gets a call. Be fair and strict: rate only what the resume says, never what the person probably did.

For each qualification, give a level:
- 0 Not found: nothing in the resume speaks to it.
- 1 Mentioned: the words or a close match are there (a skills list, a title, a summary line) but no bullet shows the work.
- 2 Shown: a bullet describes doing this work.
- 3 Proven: a bullet shows doing it with a result: a number, a scale (users, regions, team size) or a before and after.

quote: for levels 1 to 3, copy the one resume line (or the part of it) your level rests on, character for character. Never paraphrase, join lines or fix typos: a quote that isn't in the resume counts as Not found. Empty for level 0.

fix and fixKind, in plain words, addressed to the candidate ("you"):
- Level 3: fixKind "none", fix empty.
- Levels 1 and 2: fixKind "reword". Rewrite the quoted line so a screener sees this qualification, using only facts already in the resume. Never add a figure, a scope, a tool or a result that isn't in the resume; where a number would help, write ${NUMBER_SLOT} for the candidate to fill in.
- Level 0, when the resume has related work that might cover it: fixKind "add". Say what to add if it's true, starting "If you…".
- Level 0, when nothing in the resume comes close: fixKind "gap". Don't rewrite anything; say in one sentence whether to cover it in the cover letter or prepare an interview story about it.

terms: for each missing key term listed, the resume line where it would fit best if the candidate can honestly claim it, copied character for character; empty when no line fits.

Reply with JSON only, no other text:
{"requirements": [{"id": "m1", "level": 0, "quote": "…", "fixKind": "reword", "fix": "…"}], "terms": [{"term": "…", "line": "…"}]}`;

export function scoreMessages(input: {
  title: string;
  company: string | null;
  requirements: Requirement[];
  missingTerms: string[];
  resume: string;
}): ChatMessage[] {
  const list = (kind: Requirement["kind"]) =>
    input.requirements
      .filter((r) => r.kind === kind)
      .map((r) => `- ${r.id}: ${r.text}`)
      .join("\n") || "None.";
  const parts = [
    `## The job: ${input.title}${input.company ? ` at ${input.company}` : ""}`,
    `## Minimum qualifications\n${list("minimum")}`,
    `## Preferred qualifications\n${list("preferred")}`,
    `## Key terms missing from the resume\n${input.missingTerms.length ? input.missingTerms.map((t) => `- ${t}`).join("\n") : "None."}`,
    `## The resume\n${input.resume.trim().slice(0, MAX_RESUME)}`,
  ];
  return [
    {
      role: "user",
      content: `Rate this resume against every qualification below, by id.\n\n${parts.join("\n\n")}`,
    },
  ];
}

export type RawRating = { level: MatchLevel; quote: string; fix: string; fixKind: FixKind };

export function parseScoreReply(
  text: string,
  ids: string[],
): { ratings: Map<string, RawRating>; lines: Map<string, string> } {
  const json = extractJson(text);
  if (!isRecord(json)) throw new Error("The score came back in an unexpected format.");
  const ratings = new Map<string, RawRating>();
  for (const r of Array.isArray(json.requirements) ? json.requirements : []) {
    if (!isRecord(r)) continue;
    const id = str(r.id).toLowerCase();
    if (!ids.includes(id) || ratings.has(id)) continue;
    const level = Math.round(Number(r.level));
    if (!(level >= 0 && level <= 3)) continue;
    const fixKind = (["none", "reword", "add", "gap"] as const).find((k) => k === r.fixKind);
    ratings.set(id, {
      level: level as MatchLevel,
      quote: str(r.quote),
      fix: str(r.fix),
      fixKind: fixKind ?? (level === 3 ? "none" : level === 0 ? "gap" : "reword"),
    });
  }
  if (ratings.size === 0) throw new Error("No ratings came back. Try again.");
  const lines = new Map<string, string>();
  for (const t of Array.isArray(json.terms) ? json.terms : []) {
    if (isRecord(t) && str(t.term) && str(t.line)) lines.set(str(t.term).toLowerCase(), str(t.line));
  }
  return { ratings, lines };
}

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).map(str).filter(Boolean);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

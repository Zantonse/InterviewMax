// Resume match (Dec 2026): an ATS-style score out of 100 for the user's resume against one target
// job's posting, the way a recruiter screening in an ATS would read it. Plan:
// https://claude.ai/artifact/3wjmp8c7FeoC7KjhztbZMm
//
// The model only rates each qualification (with a quoted resume line) and suggests fixes. Every
// number on the card is worked out here, in plain code: the parts, the total, the band and the
// knockout flag. Nothing from the resume ever fills About me or a story.

// How strongly the resume shows one qualification.
export type MatchLevel = 0 | 1 | 2 | 3;

export const LEVELS: { level: MatchLevel; label: string; hint: string }[] = [
  { level: 0, label: "Not found", hint: "Nothing in the resume speaks to it." },
  { level: 1, label: "Mentioned", hint: "The words are there, but no bullet shows the work." },
  { level: 2, label: "Shown", hint: "A bullet describes doing it." },
  { level: 3, label: "Proven", hint: "A bullet shows doing it with a result: a number, a scale or a before and after." },
];

export function levelLabel(level: MatchLevel): string {
  return LEVELS[level].label;
}

// The five parts of the score and their points. Minimum qualifications carry half, because that
// is what a screener checks first.
export const PARTS = [
  { id: "minimum", label: "Minimum qualifications", points: 50 },
  { id: "preferred", label: "Preferred qualifications", points: 20 },
  { id: "keywords", label: "Keyword coverage", points: 15 },
  { id: "evidence", label: "Evidence strength", points: 10 },
  { id: "readability", label: "Readability for an ATS", points: 5 },
] as const;
export type PartId = (typeof PARTS)[number]["id"];

export const BANDS = [
  { id: "strong", label: "Strong match", min: 80 },
  { id: "competitive", label: "Competitive, fix the gaps", min: 60 },
  { id: "stretch", label: "Stretch", min: 0 },
] as const;
export type BandId = (typeof BANDS)[number]["id"];

export function bandFor(total: number): (typeof BANDS)[number] {
  return BANDS.find((b) => total >= b.min) ?? BANDS[BANDS.length - 1];
}

export const MAX_REQUIREMENTS = 12;
export const MAX_TERMS = 25;
export const MAX_TAILORED_LENGTH = 12000;

export type RequirementKind = "minimum" | "preferred";

export type Requirement = {
  // m1, m2… for minimum, p1, p2… for preferred.
  id: string;
  kind: RequirementKind;
  text: string;
  // True when the posting had no qualifications headings and the model sorted its lines.
  inferred: boolean;
};

// What to do about a qualification that isn't proven.
// reword: the resume has it, the line doesn't say it well. add: say it, if it's true.
// gap: a real gap, for the cover letter or the interview, never a rewrite.
export type FixKind = "none" | "reword" | "add" | "gap";

export type RequirementResult = Requirement & {
  level: MatchLevel;
  // The resume line the level rests on, copied from the resume and checked in code.
  quote: string;
  fix: string;
  fixKind: FixKind;
  // Why code changed the model's level, when it did.
  note: string;
};

export type TermResult = {
  term: string;
  found: boolean;
  // The word in the resume that matched, when it was a synonym ("LMS" for "learning platform").
  via: string;
  // For a missing term: the resume line it would fit best, copied from the resume. Empty if none.
  line: string;
};

export type ReadabilityCheck = { id: string; label: string; ok: boolean; note: string };

export type MatchParts = Record<PartId, number>;

export type ResumeMatch = {
  version: 1;
  scoredAt: string;
  model: string;
  // What was scored, so the card can say when the resume or the posting changed since.
  basis: { resume: string; posting: string; source: "profile" | "tailored" };
  // A version of the resume pasted for this job only. Empty when the profile resume was scored.
  tailoredText: string;
  requirements: RequirementResult[];
  terms: TermResult[];
  // Where the key terms came from: Lightcast's skills list, or the posting read by the model.
  termSource: "lightcast" | "posting";
  evidence: { cited: number; withResult: number };
  readability: ReadabilityCheck[];
  // Lines from the posting a resume rarely settles (degree, years, location, visa).
  checkYourself: string[];
  parts: MatchParts;
  total: number;
  previousTotal: number | null;
};

// ---- Scoring (plain code) ----

const round1 = (n: number) => Math.round(n * 10) / 10;

function levelShare(results: RequirementResult[]): number {
  if (results.length === 0) return 1;
  return results.reduce((sum, r) => sum + r.level, 0) / (results.length * 3);
}

export function scoreParts(input: {
  requirements: RequirementResult[];
  terms: TermResult[];
  evidence: { cited: number; withResult: number };
  readability: ReadabilityCheck[];
}): { parts: MatchParts; total: number } {
  const minimum = input.requirements.filter((r) => r.kind === "minimum");
  const preferred = input.requirements.filter((r) => r.kind === "preferred");
  // A posting with no preferred list doesn't cost points: its share counts as the minimum's.
  const preferredShare = preferred.length ? levelShare(preferred) : levelShare(minimum);
  const termShare = input.terms.length
    ? input.terms.filter((t) => t.found).length / input.terms.length
    : 0;
  const evidenceShare = input.evidence.cited ? input.evidence.withResult / input.evidence.cited : 0;
  const readShare = input.readability.length
    ? input.readability.filter((c) => c.ok).length / input.readability.length
    : 0;
  const parts: MatchParts = {
    minimum: round1(levelShare(minimum) * 50),
    preferred: round1(preferredShare * 20),
    keywords: round1(termShare * 15),
    evidence: round1(evidenceShare * 10),
    readability: round1(readShare * 5),
  };
  const total = Math.round(Object.values(parts).reduce((a, b) => a + b, 0));
  return { parts, total };
}

// Minimum qualifications the resume doesn't show at all: a screener would likely stop here.
export function knockouts(match: Pick<ResumeMatch, "requirements">): RequirementResult[] {
  return match.requirements.filter((r) => r.kind === "minimum" && r.level === 0);
}

// ---- Change detection ----

// A short fingerprint of a text (FNV-1a), to tell whether the resume or posting changed.
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  const s = text.replace(/\s+/g, " ").trim();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

// ---- Reading a saved match back ----

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const isLevel = (v: unknown): v is MatchLevel => v === 0 || v === 1 || v === 2 || v === 3;
const FIX_KINDS: FixKind[] = ["none", "reword", "add", "gap"];

export function parseResumeMatch(value: unknown): ResumeMatch | null {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.requirements)) return null;
  const basis = isRecord(value.basis) ? value.basis : {};
  const requirements: RequirementResult[] = value.requirements.flatMap((r): RequirementResult[] => {
    if (!isRecord(r) || !str(r.text) || !isLevel(r.level)) return [];
    return [
      {
        id: str(r.id),
        kind: r.kind === "preferred" ? "preferred" : "minimum",
        text: str(r.text),
        inferred: r.inferred === true,
        level: r.level,
        quote: str(r.quote),
        fix: str(r.fix),
        fixKind: FIX_KINDS.find((k) => k === r.fixKind) ?? "none",
        note: str(r.note),
      },
    ];
  });
  const terms: TermResult[] = (Array.isArray(value.terms) ? value.terms : []).flatMap(
    (t): TermResult[] =>
      isRecord(t) && str(t.term)
        ? [{ term: str(t.term), found: t.found === true, via: str(t.via), line: str(t.line) }]
        : [],
  );
  const readability: ReadabilityCheck[] = (
    Array.isArray(value.readability) ? value.readability : []
  ).flatMap((c): ReadabilityCheck[] =>
    isRecord(c) && str(c.id)
      ? [{ id: str(c.id), label: str(c.label), ok: c.ok === true, note: str(c.note) }]
      : [],
  );
  const parts = isRecord(value.parts) ? value.parts : {};
  const evidence = isRecord(value.evidence) ? value.evidence : {};
  return {
    version: 1,
    scoredAt: str(value.scoredAt),
    model: str(value.model),
    basis: {
      resume: str(basis.resume),
      posting: str(basis.posting),
      source: basis.source === "tailored" ? "tailored" : "profile",
    },
    tailoredText: str(value.tailoredText),
    requirements,
    terms,
    termSource: value.termSource === "lightcast" ? "lightcast" : "posting",
    evidence: { cited: num(evidence.cited), withResult: num(evidence.withResult) },
    readability,
    checkYourself: (Array.isArray(value.checkYourself) ? value.checkYourself : [])
      .map(str)
      .filter(Boolean),
    parts: {
      minimum: num(parts.minimum),
      preferred: num(parts.preferred),
      keywords: num(parts.keywords),
      evidence: num(parts.evidence),
      readability: num(parts.readability),
    },
    total: num(value.total),
    previousTotal: typeof value.previousTotal === "number" ? value.previousTotal : null,
  };
}

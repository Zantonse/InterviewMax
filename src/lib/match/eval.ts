import { knockouts, type MatchLevel, type ResumeMatch } from "./content";

// Evals for Resume match (plan, "Evals"): the hand-scored set and the simulated fit ladder.
// Plain code, so it's tested; scripts/resume-eval.mts runs the models and prints the reports.

// ---- 1. Hand-scored set ----
// A folder holds pairs.json (the resumes and postings: user data, never in the repo) and
// grades.csv: one row per qualification with your level (0-3), and one "total" row per pair with
// your total. `npm run eval:resume -- template <folder>` writes grades.csv with the app's levels
// filled in and yours blank.

export type EvalPair = {
  id: string;
  title: string;
  company: string | null;
  posting: string;
  resume: string;
};

export function parsePairs(value: unknown): EvalPair[] {
  if (!Array.isArray(value)) throw new Error("pairs.json must be a list of pairs.");
  return value.map((p, i) => {
    const r = (typeof p === "object" && p ? p : {}) as Record<string, unknown>;
    const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
    if (!str("posting") || !str("resume")) throw new Error(`Pair ${i + 1} needs a posting and a resume.`);
    return {
      id: str("id") || `pair${i + 1}`,
      title: str("title") || "Untitled job",
      company: str("company") || null,
      posting: str("posting"),
      resume: str("resume"),
    };
  });
}

export type HandGrade = { pairId: string; reqId: string; requirement: string; level: number | null };

function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      cells.push(cur);
      cur = "";
    } else cur += c;
  }
  cells.push(cur);
  return cells.map((s) => s.trim());
}

const csvCell = (s: string | number) => {
  const t = String(s);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export const GRADES_HEADER = "pair_id,req_id,requirement,app_level,your_level";

// grades.csv: your_level is the hand grade (a 0-3 level, or the total on the "total" row).
// Blank cells are left out of the comparison.
export function parseGradesCsv(text: string): HandGrade[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const header = csvCells(lines[0] ?? "").map((h) => h.toLowerCase());
  const at = (name: string) => header.indexOf(name);
  if (at("pair_id") < 0 || at("req_id") < 0 || at("your_level") < 0) {
    throw new Error(`grades.csv needs the columns ${GRADES_HEADER}`);
  }
  return lines.slice(1).map((line) => {
    const cells = csvCells(line);
    const raw = cells[at("your_level")] ?? "";
    return {
      pairId: cells[at("pair_id")] ?? "",
      reqId: (cells[at("req_id")] ?? "").toLowerCase(),
      requirement: cells[at("requirement")] ?? "",
      level: raw === "" || Number.isNaN(Number(raw)) ? null : Number(raw),
    };
  });
}

export function gradesTemplate(scored: { pair: EvalPair; match: ResumeMatch }[]): string {
  const rows = [GRADES_HEADER];
  for (const { pair, match } of scored) {
    for (const r of match.requirements) {
      rows.push([pair.id, r.id, r.text, r.level, ""].map(csvCell).join(","));
    }
    rows.push([pair.id, "total", "Your total out of 100", match.total, ""].map(csvCell).join(","));
  }
  return `${rows.join("\n")}\n`;
}

export type HandBar = { label: string; value: number; target: number; pass: boolean; detail: string };

// The plan's bars: total within 5 points on 80% of pairs, level exact on 70% and within one on
// 95%, the knockout banner agreeing on every pair, and the same pair 3 times within 3 points.
export function compareHand(
  grades: HandGrade[],
  runs: Map<string, ResumeMatch[]>,
): { bars: HandBar[]; disagreements: string[] } {
  const disagreements: string[] = [];
  let levels = 0;
  let exact = 0;
  let withinOne = 0;
  let totals = 0;
  let totalsClose = 0;
  let knockPairs = 0;
  let knockAgree = 0;
  let spreadPairs = 0;
  let spreadOk = 0;

  for (const [pairId, matches] of runs) {
    if (matches.length === 0) continue;
    const first = matches[0];
    const mine = grades.filter((g) => g.pairId === pairId && g.level !== null);
    for (const g of mine.filter((g) => g.reqId !== "total")) {
      const app = first.requirements.find((r) => r.id === g.reqId);
      if (!app) continue;
      levels++;
      const diff = Math.abs(app.level - g.level!);
      if (diff === 0) exact++;
      if (diff <= 1) withinOne++;
      if (diff >= 2) disagreements.push(`${pairId} ${g.reqId}: app ${app.level}, you ${g.level} (${g.requirement || app.text})`);
    }
    const myTotal = mine.find((g) => g.reqId === "total")?.level;
    if (myTotal !== undefined && myTotal !== null) {
      totals++;
      if (Math.abs(first.total - myTotal) <= 5) totalsClose++;
      else disagreements.push(`${pairId} total: app ${first.total}, you ${myTotal}`);
    }
    const myMinimum = mine.filter((g) => g.reqId.startsWith("m"));
    if (myMinimum.length) {
      knockPairs++;
      const mineOut = myMinimum.some((g) => g.level === 0);
      const appOut = knockouts(first).length > 0;
      if (mineOut === appOut) knockAgree++;
      else disagreements.push(`${pairId} knockout: app ${appOut ? "yes" : "no"}, you ${mineOut ? "yes" : "no"}`);
    }
    if (matches.length > 1) {
      spreadPairs++;
      const t = matches.map((m) => m.total);
      const spread = Math.max(...t) - Math.min(...t);
      if (spread <= 3) spreadOk++;
      else disagreements.push(`${pairId} reruns: totals ${t.join(", ")}`);
    }
  }

  const share = (a: number, b: number) => (b ? a / b : 0);
  const bar = (label: string, a: number, b: number, target: number, unit: string): HandBar => ({
    label,
    value: share(a, b),
    target,
    pass: b > 0 && share(a, b) >= target,
    detail: b ? `${a} of ${b} ${unit}` : `no ${unit} graded`,
  });
  return {
    bars: [
      bar("Total within 5 points of yours", totalsClose, totals, 0.8, "pairs"),
      bar("Level the same as yours", exact, levels, 0.7, "qualifications"),
      bar("Level within one of yours", withinOne, levels, 0.95, "qualifications"),
      bar("Knockout banner agrees with yours", knockAgree, knockPairs, 1, "pairs"),
      bar("Reruns within 3 points", spreadOk, spreadPairs, 1, "pairs rerun"),
    ],
    disagreements,
  };
}

// ---- 2. Simulated fit ladder ----

export const LADDER = [
  { id: "strong", label: "Strong fit" },
  { id: "medium", label: "Medium fit" },
  { id: "weak", label: "Weak fit" },
  { id: "stuffed", label: "Keyword-stuffed (every term, no results)" },
  { id: "twocol", label: "Strong fit in a two-column layout" },
] as const;
export type LadderId = (typeof LADDER)[number]["id"];

// What a two-column PDF looks like once an ATS has pulled its text out: two narrow columns read
// across, so short pieces of each column alternate. Made in code from the strong resume, so the
// only difference is the layout.
export function asTwoColumns(resume: string): string {
  const lines = resume.split("\n").filter((l) => l.trim());
  const mid = Math.ceil(lines.length / 2);
  const narrow = (part: string[]) => {
    const words = part.join(" ").split(/\s+/).filter(Boolean);
    const out: string[] = [];
    for (let i = 0; i < words.length; i += 3) out.push(words.slice(i, i + 3).join(" "));
    return out;
  };
  const left = narrow(lines.slice(0, mid));
  const right = narrow(lines.slice(mid));
  const out: string[] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i]) out.push(left[i]);
    if (right[i]) out.push(right[i]);
  }
  return out.join("\n");
}

export type LadderCheck = { label: string; pass: boolean; detail: string };

export function ladderChecks(scores: Partial<Record<LadderId, ResumeMatch>>): LadderCheck[] {
  const t = (id: LadderId) => scores[id]?.total;
  const checks: LadderCheck[] = [];
  const add = (label: string, pass: boolean, detail: string) => checks.push({ label, pass, detail });
  const strong = t("strong");
  const medium = t("medium");
  const weak = t("weak");
  const stuffed = t("stuffed");
  if (strong === undefined || medium === undefined || weak === undefined) {
    add("All three fit levels scored", false, "a resume failed to score");
    return checks;
  }
  add("Strong fit scores 80 or more", strong >= 80, `strong ${strong}`);
  add("Medium at least 10 below strong", medium <= strong - 10, `strong ${strong}, medium ${medium}`);
  add("Weak at least 10 below medium", weak <= medium - 10, `medium ${medium}, weak ${weak}`);
  add("Weak shows the knockout banner", knockouts(scores.weak!).length > 0, `${knockouts(scores.weak!).length} minimums not found`);
  if (stuffed !== undefined) {
    add("Keywords alone can't beat strong", stuffed < strong, `strong ${strong}, stuffed ${stuffed}`);
  }
  const twocol = scores.twocol;
  if (twocol) {
    const layout = twocol.readability.find((c) => c.id === "layout");
    add(
      "Two-column layout loses readability points and says why",
      Boolean(layout && !layout.ok && layout.note) && twocol.parts.readability < scores.strong!.parts.readability,
      `readability ${twocol.parts.readability} vs ${scores.strong!.parts.readability}`,
    );
  }
  return checks;
}

export const WRITER_SYSTEM = `You write realistic test resumes, in plain text, for checking a resume screening tool. Use invented people and companies, an example.com email address and a 555 phone number. 350 to 650 words. Plain headings on their own lines: Summary, Experience, Education, Skills. Each role on its own line with title, company and years (for example "2019 to 2024"), then bullets starting with "- ". Reply with the resume text only.`;

export function writerPrompt(posting: string, fit: Exclude<LadderId, "twocol">): string {
  const how: Record<typeof fit, string> = {
    strong:
      "A strong fit: clearly meets every minimum qualification and most preferred ones, each shown in a bullet with a real-sounding result (numbers, scale or before and after).",
    medium:
      "A medium fit: meets about two thirds of the minimum qualifications, shown in bullets with few numbers, and misses two minimums entirely. Some preferred ones.",
    weak:
      "A weak fit: an adjacent field. Meets at most two minimum qualifications, and those only loosely. No preferred ones.",
    stuffed:
      "A keyword stuffer: the weak fit's real experience (an adjacent field, at most two minimums loosely met), but the summary and a long skills list repeat nearly every keyword from the posting. No bullet shows results for those keywords.",
  };
  return `Write a resume for this candidate applying to the posting below.\n\nCandidate: ${how[fit]}\n\n## The posting\n${posting}`;
}

export function levelSummary(match: ResumeMatch): string {
  const count = (l: MatchLevel) => match.requirements.filter((r) => r.level === l).length;
  return `${match.total}/100 (levels 3:${count(3)} 2:${count(2)} 1:${count(1)} 0:${count(0)})`;
}

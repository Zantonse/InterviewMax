import { findNumbers, untracedNumbers } from "@/lib/stories/numbers";
import type { MatchLevel, ReadabilityCheck, RequirementResult } from "./content";

// The plain-code checks behind Resume match: every quote must really be in the resume, "Proven"
// needs a result in the quoted line, fixes can't add figures, and the readability checks.

function forQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/^\s*(?:[-*•·●▪◦‣]|\d{1,2}[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Whether a quote was copied from the resume. Small differences in spacing, quote marks, dashes
// and bullets don't matter; a quote cut with "…" must have each piece in the resume.
export function quoteInResume(quote: string, resume: string): boolean {
  const text = forQuote(resume);
  const pieces = forQuote(quote)
    .replace(/^["'(]+|["').,;:]+$/g, "")
    .split(/\s*(?:…|\.\.\.)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (pieces.length === 0) return false;
  return pieces.every((p) => p.length >= 8 && text.includes(p));
}

const RESULT_WORDS =
  /\b(from\s.{1,40}\sto\s|increas|decreas|reduc|cut\b|cutting|grew|grow|doubl|tripl|halv|improv|rais|lift|sav(ed|ing)|boost|accelerat|shorten|lower|higher|faster|across\s+(all|every|the)\s|global|worldwide|company[\s-]wide|org[\s-]wide|enterprise[\s-]wide|nationwide)/i;

// Whether a resume line shows a result: a number, a before and after, or a scale.
export function hasResult(line: string): boolean {
  return findNumbers(line, { includeCommonWords: false }).length > 0 || RESULT_WORDS.test(line);
}

// Holds the model's rating to what its quote supports. A level with no quote found in the resume
// is Not found; Proven needs a result in the quoted line.
export function checkLevel(
  raw: { level: MatchLevel; quote: string },
  resume: string,
): { level: MatchLevel; quote: string; note: string } {
  if (raw.level === 0) return { level: 0, quote: "", note: "" };
  if (!raw.quote.trim() || !quoteInResume(raw.quote, resume)) {
    return {
      level: 0,
      quote: "",
      note: "The scorer named a line that isn't in your resume, so this counts as not found.",
    };
  }
  if (raw.level === 3 && !hasResult(raw.quote)) {
    return {
      level: 2,
      quote: raw.quote,
      note: "Proven needs a result in the line: a number, a scale or a before and after.",
    };
  }
  return { level: raw.level, quote: raw.quote, note: "" };
}

export const NUMBER_SLOT = "[number]";

// A suggested rewrite may only use figures already in the resume. One that adds a figure is
// swapped for plain advice, so the card never puts a number in the user's mouth.
export function checkFix(fix: string, resume: string): string {
  const text = fix.replace(/\s+/g, " ").trim().slice(0, 400);
  if (!text) return "";
  if (untracedNumbers(text.replaceAll(NUMBER_SLOT, ""), resume).length > 0) {
    return `Reword this line to show what came of the work. If you have a number for it, add it yourself: ${NUMBER_SLOT}.`;
  }
  return text;
}

// Of the resume lines cited as evidence, how many show a result.
export function evidenceStrength(results: RequirementResult[]): {
  cited: number;
  withResult: number;
} {
  const quotes = [...new Set(results.filter((r) => r.level > 0 && r.quote).map((r) => forQuote(r.quote)))];
  return { cited: quotes.length, withResult: quotes.filter(hasResult).length };
}

const HEADINGS = [
  /^(work |professional |relevant )?(experience|employment|work history|career history)\b/i,
  /^(education|academic|degrees?)\b/i,
  /^(skills|technical skills|core skills|competencies|core competencies|tools)\b/i,
  /^(summary|profile|professional summary|about( me)?)\b/i,
  /^(certifications?|licenses|awards|projects|publications|volunteer)\b/i,
];

// Five checks of whether an ATS can read the resume cleanly, worked out from its text.
// fromFile is false for pasted text, whose layout can't be seen.
export function readabilityChecks(resume: string, fromFile: boolean): ReadabilityCheck[] {
  const lines = resume.split("\n").map((l) => l.trim()).filter(Boolean);
  const headingLines = lines.filter((l) => l.length <= 40 && HEADINGS.some((h) => h.test(l)));
  const headingKinds = HEADINGS.filter((h) => headingLines.some((l) => h.test(l))).length;
  const years = resume.match(/\b(19[6-9]\d|20[0-4]\d)\b/g) ?? [];
  const contact =
    /[\w.+-]+@[\w-]+\.[\w.]+/.test(resume) || /(\+?\d[\d\s().-]{8,}\d)/.test(resume);
  const words = resume.split(/\s+/).filter(Boolean).length;
  // Text read out of a two-column layout or a table comes apart into many lines of a few words.
  const tiny = lines.filter((l) => l.split(/\s+/).length <= 3 && !HEADINGS.some((h) => h.test(l)));
  const scattered = lines.length >= 12 && tiny.length / lines.length > 0.5;

  return [
    {
      id: "headings",
      label: "Clear section headings",
      ok: headingKinds >= 2,
      note:
        headingKinds >= 2
          ? ""
          : "Use plain headings an ATS knows, like Experience, Education and Skills.",
    },
    {
      id: "dates",
      label: "Dated roles",
      ok: new Set(years).size >= 2,
      note: new Set(years).size >= 2 ? "" : "Put start and end years on each role.",
    },
    {
      id: "contact",
      label: "Contact line",
      ok: contact,
      note: contact ? "" : "Add an email address or phone number at the top.",
    },
    {
      id: "length",
      label: "One to two pages",
      ok: words >= 250 && words <= 1400,
      note:
        words < 250
          ? `About ${words} words: likely too thin for a screener to find evidence.`
          : words > 1400
            ? `About ${words} words: likely over two pages. Cut older roles to a line each.`
            : "",
    },
    {
      id: "layout",
      label: "Reads in order",
      ok: !scattered,
      note: scattered
        ? "Much of the text came out as scattered short lines, which usually means columns or a table. Use one column."
        : fromFile
          ? ""
          : "Pasted text can't show the layout. Upload the file to check columns and tables.",
    },
  ];
}

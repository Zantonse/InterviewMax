import { MAX_REQUIREMENTS, type Requirement, type RequirementKind } from "./content";

// Reads a posting's qualifications in plain code: the lines under headings like "Minimum
// Qualifications" or "Nice to have". Most postings have them; when one doesn't, the posting step
// (matchPosting) sorts its lines instead and they're marked inferred.

const MAX_LINE = 300;

const PREFERRED_HEADING =
  /^(preferred|bonus|nice[\s-]to[\s-]have|nice to haves|desired|ideal(ly)?|pluses|extra credit|it(['’]s| is| would be) (a )?(plus|great|nice|bonus)|you might also have|we(['’]d| would) love)/i;
const MINIMUM_HEADING =
  /^(minimum|basic|required|requirements|must[\s-]haves?|qualifications|what you(['’]ll)? (need|bring)|what we(['’]re)? look(ing)? for|who you are|you (have|bring|are|might be)|about you|skills (and|&) experience|your experience)/i;
// Any other heading: the end of a qualifications list.
const OTHER_HEADING =
  /^(about|responsibilities|key responsibilities|what you(['’]ll)? do|the role|benefits|perks|logistics|compensation|annual salary|salary|how we(['’]re)? different|location|why|our|equal|come work|the team|day to day|in this role)/i;

const BULLET = /^\s*(?:[-*•·●▪◦‣–]|\d{1,2}[.)])\s+/;

function isHeading(line: string): boolean {
  const t = line.trim().replace(/[:：]$/, "");
  if (!t || BULLET.test(line) || t.length > 70) return false;
  if (/[.!?]$/.test(t)) return false;
  return PREFERRED_HEADING.test(t) || MINIMUM_HEADING.test(t) || OTHER_HEADING.test(t);
}

function headingKind(line: string): RequirementKind | "other" {
  const t = line.trim().replace(/[:：]$/, "");
  if (PREFERRED_HEADING.test(t) || /\b(preferred|nice to have|bonus)\b/i.test(t)) return "preferred";
  if (MINIMUM_HEADING.test(t)) return "minimum";
  return "other";
}

export function cleanLine(line: string): string {
  return line.replace(BULLET, "").replace(/\s+/g, " ").trim().slice(0, MAX_LINE);
}

// The qualifications under the posting's own headings, minimum first. Empty lists when it has none.
export function requirementsFromPosting(posting: string): Requirement[] {
  const lines = posting.replace(/\r\n?/g, "\n").split("\n");
  const found: Record<RequirementKind, string[]> = { minimum: [], preferred: [] };
  let current: RequirementKind | null = null;
  let sawBullet = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    if (isHeading(line)) {
      const kind = headingKind(line);
      current = kind === "other" ? null : kind;
      sawBullet = false;
      continue;
    }
    if (!current) continue;
    const bullet = BULLET.test(line);
    // A plain paragraph after the bullets ends the list (the Anthropic posting goes straight on
    // to the pay range).
    if (!bullet && sawBullet) {
      current = null;
      continue;
    }
    if (bullet) sawBullet = true;
    const text = cleanLine(line);
    // A short lead-in line ("You have:") isn't a qualification.
    if (text.split(" ").length < 3) continue;
    found[current].push(text);
  }
  return [
    ...toRequirements(found.minimum, "minimum", false),
    ...toRequirements(found.preferred, "preferred", false),
  ];
}

export function toRequirements(
  lines: string[],
  kind: RequirementKind,
  inferred: boolean,
): Requirement[] {
  const seen = new Set<string>();
  return lines
    .map(cleanLine)
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, MAX_REQUIREMENTS)
    .map((text, i) => ({ id: `${kind === "minimum" ? "m" : "p"}${i + 1}`, kind, text, inferred }));
}

const CHECK_YOURSELF =
  /(minimum education|degree|field of study|years of (relevant )?experience|visa|work authori[sz]ation|authori[sz]ed to work|hybrid|on-?site|in (one of )?our offices|relocat|security clearance|clearance|travel up to|based in)/i;

// Lines a resume rarely settles, for the user to check themselves: degree, years, location, visa.
// Qualifications already scored are left out.
export function checkYourselfLines(posting: string, scored: string[] = []): string[] {
  const out: string[] = [];
  const skip = new Set(scored.map((t) => t.toLowerCase()));
  for (const raw of posting.split(/\n+/)) {
    const line = cleanLine(raw);
    if (line.length < 12 || !CHECK_YOURSELF.test(line) || skip.has(line.toLowerCase())) continue;
    const short = line.length > 180 ? `${line.slice(0, 177).replace(/\s+\S*$/, "")}…` : line;
    if (!out.includes(short)) out.push(short);
    if (out.length >= 5) break;
  }
  return out;
}

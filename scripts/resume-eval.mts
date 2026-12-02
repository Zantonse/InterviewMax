// Resume match evals (plan, "Evals"). Three modes:
//
//   npm run eval:resume -- template <folder>
//       Scores each pair in <folder>/pairs.json once and writes <folder>/grades.csv with the app's
//       levels filled in and a blank your_level column (one row per qualification, plus a "total"
//       row per pair). Fill in your_level, then run hand.
//   npm run eval:resume -- hand <folder> [--runs 3]
//       Scores every pair --runs times and compares with your grades. Bars: total within 5 points on
//       80% of pairs, level exact on 70% and within one on 95%, knockout agreeing on every pair,
//       reruns within 3 points. Exit 1 if a bar fails.
//   npm run eval:resume -- ladder [--postings dir] [--out dir]
//       For each posting in scripts/resume-eval/postings, a writer model writes a strong, medium,
//       weak and keyword-stuffed resume; code makes a two-column copy of the strong one. All five
//       are scored and checked against the ladder bars. Exit 1 if a check fails.
//
// pairs.json is a list of {id, title, company, posting, resume}. Resumes are user data: keep the
// folder out of the repo (project files, like the story grading set).
// Reads OPENROUTER_API_KEY from .env.local or the environment. Lightcast isn't used here, so the
// scores show the built-in synonyms. About 2 to 4 cents per score.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { STEP_MODELS } from "../src/lib/ai/config";
import { buildProvider } from "../src/lib/ai/registry";
import type { ResumeMatch } from "../src/lib/match/content";
import {
  LADDER,
  WRITER_SYSTEM,
  asTwoColumns,
  compareHand,
  gradesTemplate,
  ladderChecks,
  levelSummary,
  parseGradesCsv,
  parsePairs,
  writerPrompt,
  type EvalPair,
  type LadderId,
} from "../src/lib/match/eval";
import { runMatch, type Generate } from "../src/lib/match/score";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "3" },
    postings: { type: "string", default: "scripts/resume-eval/postings" },
    out: { type: "string" },
  },
});
const [mode, folder] = positionals;

const generate: Generate = async (step, input) => {
  const cfg = STEP_MODELS[step];
  const result = await buildProvider(cfg.provider).generate({
    model: cfg.model,
    effort: cfg.effort,
    system: input.system,
    messages: input.messages,
  });
  return { text: result.text, model: result.model };
};

function score(pair: EvalPair, resume = pair.resume, fromFile = true): Promise<ResumeMatch> {
  return runMatch(
    {
      title: pair.title,
      company: pair.company,
      posting: pair.posting,
      resume,
      fromFile,
      source: "profile",
      tailoredText: "",
      previousTotal: null,
    },
    { generate },
  );
}

function loadPairs(dir: string): EvalPair[] {
  return parsePairs(JSON.parse(readFileSync(join(dir, "pairs.json"), "utf8")));
}

async function template(dir: string) {
  const pairs = loadPairs(dir);
  const scored = [];
  for (const pair of pairs) {
    console.log(`Scoring ${pair.id}…`);
    scored.push({ pair, match: await score(pair) });
  }
  const file = join(dir, "grades.csv");
  if (existsSync(file)) throw new Error(`${file} already exists: move it away first.`);
  writeFileSync(file, gradesTemplate(scored));
  console.log(`Wrote ${file}. Fill in your_level (0-3, and your total on each "total" row).`);
}

async function hand(dir: string) {
  const pairs = loadPairs(dir);
  const grades = parseGradesCsv(readFileSync(join(dir, "grades.csv"), "utf8"));
  const runs = Math.max(1, Number(values.runs) || 1);
  const results = new Map<string, ResumeMatch[]>();
  for (const pair of pairs) {
    const settled = await Promise.allSettled(Array.from({ length: runs }, () => score(pair)));
    const ok = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    settled.forEach((s) => s.status === "rejected" && console.error(`${pair.id}: ${s.reason}`));
    results.set(pair.id, ok);
    console.log(`${pair.id}: ${ok.map(levelSummary).join(" | ")}`);
  }
  const { bars, disagreements } = compareHand(grades, results);
  const report = [
    `# Resume match: hand-scored set (${new Date().toISOString()})`,
    "",
    `Scorer: ${STEP_MODELS.matchScore.model}. ${pairs.length} pairs × ${runs} runs.`,
    "",
    "| Bar | Result | Target | |",
    "| --- | --- | --- | --- |",
    ...bars.map(
      (b) => `| ${b.label} | ${Math.round(b.value * 100)}% (${b.detail}) | ${Math.round(b.target * 100)}% | ${b.pass ? "pass" : "FAIL"} |`,
    ),
    "",
    "## Disagreements",
    ...(disagreements.length ? disagreements.map((d) => `- ${d}`) : ["None."]),
  ].join("\n");
  writeOut(dir, "hand", report, results);
  if (bars.some((b) => !b.pass)) process.exitCode = 1;
}

async function ladder() {
  const dir = values.postings!;
  const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));
  const writer = STEP_MODELS.storyWrite;
  const lines: string[] = [`# Resume match: simulated fit ladder (${new Date().toISOString()})`, ""];
  const all: Record<string, unknown> = {};
  let failed = false;
  for (const file of files) {
    const posting = readFileSync(join(dir, file), "utf8");
    const title = posting.split("\n")[0].trim();
    const pair: EvalPair = { id: basename(file, ".txt"), title, company: null, posting, resume: "" };
    const resumes: Partial<Record<LadderId, string>> = {};
    for (const fit of ["strong", "medium", "weak", "stuffed"] as const) {
      const reply = await buildProvider(writer.provider).generate({
        model: writer.model,
        effort: "low",
        system: WRITER_SYSTEM,
        messages: [{ role: "user", content: writerPrompt(posting, fit) }],
      });
      resumes[fit] = reply.text.trim();
    }
    if (resumes.strong) resumes.twocol = asTwoColumns(resumes.strong);
    const scores: Partial<Record<LadderId, ResumeMatch>> = {};
    for (const { id } of LADDER) {
      if (!resumes[id]) continue;
      try {
        scores[id] = await score(pair, resumes[id]);
      } catch (err) {
        console.error(`${pair.id} ${id}: ${err}`);
      }
    }
    const checks = ladderChecks(scores);
    failed ||= checks.some((c) => !c.pass);
    lines.push(
      `## ${title}`,
      "",
      ...LADDER.map((l) => `- ${l.label}: ${scores[l.id] ? levelSummary(scores[l.id]!) : "not scored"}`),
      "",
      ...checks.map((c) => `- ${c.pass ? "pass" : "FAIL"}: ${c.label} (${c.detail})`),
      "",
    );
    all[pair.id] = { resumes, scores };
    console.log(lines.slice(-(LADDER.length + checks.length + 4)).join("\n"));
  }
  writeOut(values.out ?? "resume-eval-out", "ladder", lines.join("\n"), all);
  if (failed) process.exitCode = 1;
}

function writeOut(dir: string, name: string, report: string, raw: unknown) {
  const out = join(dir, "results");
  mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  writeFileSync(join(out, `${name}-${stamp}.md`), `${report}\n`);
  writeFileSync(
    join(out, `${name}-${stamp}.json`),
    JSON.stringify(raw instanceof Map ? Object.fromEntries(raw) : raw, null, 2),
  );
  console.log(`\n${report}\n\nSaved to ${out}/`);
}

if (mode === "template" && folder) await template(folder);
else if (mode === "hand" && folder) await hand(folder);
else if (mode === "ladder") await ladder();
else {
  console.error("Usage: npm run eval:resume -- template <folder> | hand <folder> [--runs 3] | ladder");
  process.exitCode = 2;
}

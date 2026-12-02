import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkFix, checkLevel, hasResult, quoteInResume, readabilityChecks } from "./checks";
import { bandFor, fingerprint, knockouts, parseResumeMatch, scoreParts, type RequirementResult } from "./content";
import { parseExtract } from "./skills";
import { asTwoColumns, compareHand, gradesTemplate, ladderChecks, parseGradesCsv, parsePairs } from "./eval";
import { readdirSync } from "node:fs";
import { checkYourselfLines, requirementsFromPosting } from "./posting";
import { parseScoreReply } from "./prompts";
import { runMatch, type Generate } from "./score";
import { findTerm, variantsOf } from "./synonyms";

const ANTHROPIC = readFileSync(
  join(process.cwd(), "scripts/resume-eval/postings/anthropic-head-of-enablement.txt"),
  "utf8",
);

const RESUME = `Jordan Example
jordan@example.com · (555) 010-2000

Summary
Product-minded enablement leader for fast-growing SaaS sales teams.

Experience
Director, Sales Enablement, Acme Cloud (2020 to 2025)
- Launched onboarding for 600 sellers; ramp fell from 7.5 to 5.8 months
- Built a GPT-based deal coach piloted with 40 AEs
- Partnered with CRO to redesign QBR certification
- Tracked weekly active use and win rate, not completions
- Ran programs across NA and EMEA
- Selected and rolled out a new LMS for 900 users

Account Executive, Widget Co (2014 to 2017)
- Closed new business at 112% of quota

Education
BA, Communication, State University (2013)

Skills
Sales enablement, playbooks, Salesforce, coaching
`;

describe("requirementsFromPosting", () => {
  it("reads the Anthropic posting's minimum and preferred qualifications", () => {
    const reqs = requirementsFromPosting(ANTHROPIC);
    const min = reqs.filter((r) => r.kind === "minimum");
    const pref = reqs.filter((r) => r.kind === "preferred");
    expect(min).toHaveLength(7);
    expect(pref).toHaveLength(7);
    expect(min[0].id).toBe("m1");
    expect(min[0].text).toMatch(/^Deep, hands-on expertise using AI/);
    expect(min[6].text).toBe("Have run programs across multiple geographies, segments, or roles");
    expect(pref[6].text).toBe("Experience selecting and running learning platforms and enablement tools");
    // Responsibilities and the pay line are not qualifications.
    expect(reqs.some((r) => /vision and roadmap|annual compensation/i.test(r.text))).toBe(false);
    expect(reqs.every((r) => !r.inferred)).toBe(true);
  });

  it("handles other heading styles and stops at the next section", () => {
    const posting = `What you'll do\n- Ship things\n\nRequirements:\n• 5+ years building data pipelines\n• Strong SQL and Python\n\nNice to have\n- Experience with dbt and Airflow\n\nBenefits\n- Free lunch every day of the week`;
    const reqs = requirementsFromPosting(posting);
    expect(reqs.map((r) => [r.id, r.text])).toEqual([
      ["m1", "5+ years building data pipelines"],
      ["m2", "Strong SQL and Python"],
      ["p1", "Experience with dbt and Airflow"],
    ]);
  });

  it("returns nothing when the posting has no qualifications headings", () => {
    expect(requirementsFromPosting("We are hiring a designer. You will design things.")).toEqual([]);
  });
});

describe("checkYourselfLines", () => {
  it("picks the degree, years, office and visa lines", () => {
    const lines = checkYourselfLines(ANTHROPIC);
    expect(lines.some((l) => l.startsWith("Minimum education"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Minimum years of experience"))).toBe(true);
    expect(lines.some((l) => l.startsWith("Location-based hybrid policy"))).toBe(true);
    expect(lines.length).toBeLessThanOrEqual(5);
    // "sponsorship for change" in a qualification isn't a visa line.
    expect(lines.some((l) => /sponsorship for change/.test(l))).toBe(false);
  });
});

describe("synonyms", () => {
  it("counts a synonym as the same skill and says which word matched", () => {
    expect(findTerm("learning platforms", RESUME)).toEqual({ found: true, via: "lms" });
    expect(findTerm("Revenue Operations", "Partnered with RevOps on territory plans")).toEqual({
      found: true,
      via: "revops",
    });
    expect(findTerm("playbooks", RESUME)).toEqual({ found: true, via: "" });
    expect(findTerm("win rate", RESUME).found).toBe(true);
  });

  it("matches whole words only", () => {
    expect(findTerm("ai", "Maintained the email system").found).toBe(false);
    expect(findTerm("SQL", "Wrote SQL daily").found).toBe(true);
    expect(findTerm("data governance", RESUME).found).toBe(false);
  });

  it("includes singular and plural forms", () => {
    expect(variantsOf("playbook")).toContain(" playbooks ");
    expect(variantsOf("Experiments")).toContain(" experiment ");
  });
});

describe("checks", () => {
  it("finds quotes despite bullets, quote marks and spacing, but not paraphrases", () => {
    expect(quoteInResume("Launched onboarding for 600 sellers; ramp fell from 7.5 to 5.8 months", RESUME)).toBe(true);
    expect(quoteInResume("- Built a GPT-based deal coach", RESUME)).toBe(true);
    expect(quoteInResume("Launched onboarding … 600 sellers", RESUME)).toBe(true);
    expect(quoteInResume("Launched onboarding for 800 sellers", RESUME)).toBe(false);
    expect(quoteInResume("AI", RESUME)).toBe(false);
  });

  it("drops a level whose quote isn't in the resume, and holds Proven to a result", () => {
    expect(checkLevel({ level: 2, quote: "Led AI coaching for 5,000 reps" }, RESUME).level).toBe(0);
    const held = checkLevel({ level: 3, quote: "Partnered with CRO to redesign QBR certification" }, RESUME);
    expect(held.level).toBe(2);
    expect(held.note).toMatch(/Proven needs a result/);
    expect(checkLevel({ level: 3, quote: "Tracked weekly active use and win rate, not completions" }, RESUME).level).toBe(2);
    expect(checkLevel({ level: 3, quote: "ramp fell from 7.5 to 5.8 months" }, RESUME).level).toBe(3);
  });

  it("sees results in numbers, before-and-afters and scale words", () => {
    expect(hasResult("Cut ramp time from 7 to 5 months")).toBe(true);
    expect(hasResult("Rolled out across every region")).toBe(true);
    expect(hasResult("Rolled out worldwide")).toBe(true);
    expect(hasResult("Owned the onboarding program")).toBe(false);
  });

  it("never lets a fix add a figure", () => {
    expect(checkFix("Built a GPT deal coach piloted with 40 AEs; lifted win rate [number]", RESUME)).toMatch(/40 AEs/);
    expect(checkFix("Built a GPT deal coach that lifted win rate 18%", RESUME)).toMatch(/add it yourself/);
  });

  it("checks readability from the text", () => {
    const checks = readabilityChecks(RESUME, true);
    const byId = Object.fromEntries(checks.map((c) => [c.id, c.ok]));
    expect(byId).toMatchObject({ headings: true, dates: true, contact: true, layout: true });
    // This sample is short.
    expect(byId.length).toBe(false);
    const scattered = Array.from({ length: 30 }, (_, i) => (i % 3 ? "Python and SQL" : "Led migration of billing to new platform")).join("\n");
    expect(readabilityChecks(scattered, true).find((c) => c.id === "layout")!.ok).toBe(false);
  });
});

function result(kind: "minimum" | "preferred", level: 0 | 1 | 2 | 3, quote = ""): RequirementResult {
  return { id: "x", kind, text: "t", inferred: false, level, quote, fix: "", fixKind: "none", note: "" };
}

describe("scoreParts", () => {
  it("weights the parts 50/20/15/10/5 and adds them up in code", () => {
    const requirements = [
      ...[2, 1, 3, 2, 0, 3, 2].map((l) => result("minimum", l as 0 | 1 | 2 | 3)),
      ...[2, 0, 3, 2, 1, 1, 2].map((l) => result("preferred", l as 0 | 1 | 2 | 3)),
    ];
    const terms = Array.from({ length: 24 }, (_, i) => ({ term: `t${i}`, found: i < 14, via: "", line: "" }));
    const readability = Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, label: "", ok: i < 4, note: "" }));
    const { parts, total } = scoreParts({ requirements, terms, evidence: { cited: 9, withResult: 5 }, readability });
    // The plan's worked example: 31.0 + 10.5 + 8.8 + 5.6 + 4 = 60.
    expect(parts).toEqual({ minimum: 31, preferred: 10.5, keywords: 8.8, evidence: 5.6, readability: 4 });
    expect(total).toBe(60);
    expect(knockouts({ requirements })).toHaveLength(1);
  });

  it("counts a posting with no preferred list at the minimum's share", () => {
    const { parts } = scoreParts({
      requirements: [result("minimum", 3), result("minimum", 0)],
      terms: [],
      evidence: { cited: 0, withResult: 0 },
      readability: [],
    });
    expect(parts.minimum).toBe(25);
    expect(parts.preferred).toBe(10);
  });

  it("bands the total", () => {
    expect(bandFor(80).id).toBe("strong");
    expect(bandFor(79).id).toBe("competitive");
    expect(bandFor(59).id).toBe("stretch");
  });
});

describe("parseScoreReply", () => {
  it("keeps only known ids and valid levels", () => {
    const { ratings, lines } = parseScoreReply(
      '```json\n{"requirements":[{"id":"M1","level":2,"quote":"q","fixKind":"reword","fix":"f"},{"id":"m9","level":1},{"id":"p1","level":7}],"terms":[{"term":"Data governance","line":"Ran programs across NA and EMEA"}]}\n```',
      ["m1", "p1"],
    );
    expect([...ratings.keys()]).toEqual(["m1"]);
    expect(lines.get("data governance")).toBe("Ran programs across NA and EMEA");
  });
});

describe("parseExtract", () => {
  it("reads Lightcast skills, most confident first, without repeats", () => {
    expect(
      parseExtract({
        data: [
          { skill: { id: "KS1", name: "Sales Enablement" }, confidence: 0.7 },
          { skill: { id: "KS2", name: "Learning Management Systems" }, confidence: 0.95 },
          { skill: { id: "KS1", name: "Sales Enablement" }, confidence: 0.8 },
          { skill: { name: "No id" } },
        ],
      }),
    ).toEqual([
      { id: "KS2", name: "Learning Management Systems" },
      { id: "KS1", name: "Sales Enablement" },
    ]);
    expect(parseExtract(null)).toEqual([]);
  });
});

describe("runMatch", () => {
  const generate: Generate = async (step) => {
    if (step === "matchPosting") {
      return {
        model: "test/posting",
        text: JSON.stringify({
          terms: ["sales enablement", "win rate", "learning platform", "Revenue Operations", "data governance", "not in posting at all"],
          minimum: [],
          preferred: [],
        }),
      };
    }
    return {
      model: "test/score",
      text: JSON.stringify({
        requirements: [
          { id: "m1", level: 2, quote: "Built a GPT-based deal coach piloted with 40 AEs", fixKind: "reword", fix: "Built a GPT-based deal coach for 40 AEs that [number]" },
          { id: "m3", level: 3, quote: "Launched onboarding for 600 sellers; ramp fell from 7.5 to 5.8 months", fixKind: "none", fix: "" },
          { id: "m5", level: 2, quote: "Tested the program with 3 pilot teams", fixKind: "reword", fix: "x" },
          { id: "p3", level: 3, quote: "Closed new business at 112% of quota", fixKind: "none", fix: "" },
        ],
        terms: [{ term: "data governance", line: "Ran programs across NA and EMEA" }],
      }),
    };
  };

  it("scores end to end with every number worked out in code", async () => {
    const match = await runMatch(
      {
        title: "Head of Enablement",
        company: "Anthropic",
        posting: ANTHROPIC,
        resume: RESUME,
        fromFile: true,
        source: "profile",
        tailoredText: "",
        previousTotal: 41,
      },
      { generate, now: () => new Date("2026-12-02T00:00:00Z") },
    );
    expect(match.requirements).toHaveLength(14);
    const byId = Object.fromEntries(match.requirements.map((r) => [r.id, r]));
    expect(byId.m1.level).toBe(2);
    expect(byId.m3.level).toBe(3);
    // A quote that isn't in the resume counts as not found, and its rewrite becomes a gap.
    expect(byId.m5).toMatchObject({ level: 0, quote: "", fixKind: "gap" });
    // Skipped by the model, after a retry: not found, with a note.
    expect(byId.m2.level).toBe(0);
    expect(byId.m2.note).toMatch(/Not rated/);
    // Only terms the posting really uses.
    expect(match.terms.map((t) => t.term)).not.toContain("not in posting at all");
    expect(match.terms.find((t) => t.term === "learning platform")).toMatchObject({ found: true, via: "lms" });
    expect(match.terms.find((t) => t.term === "data governance")?.line).toBe("Ran programs across NA and EMEA");
    expect(match.termSource).toBe("posting");
    expect(match.evidence).toEqual({ cited: 3, withResult: 3 });
    expect(match.total).toBe(Math.round(Object.values(match.parts).reduce((a, b) => a + b, 0)));
    expect(match.previousTotal).toBe(41);
    expect(match.basis.posting).toBe(fingerprint(ANTHROPIC.trim()));
    expect(parseResumeMatch(JSON.parse(JSON.stringify(match)))).toEqual(match);
  });

  it("uses Lightcast skills from both texts when they come back", async () => {
    const calls: string[] = [];
    const match = await runMatch(
      {
        title: "Head of Enablement",
        company: null,
        posting: ANTHROPIC,
        resume: RESUME,
        fromFile: false,
        source: "profile",
        tailoredText: "",
        previousTotal: null,
      },
      {
        generate: async (step, input) => {
          calls.push(step);
          return generate(step, input);
        },
        extractSkills: async (text) =>
          text === ANTHROPIC.trim()
            ? [
                { id: "KS1", name: "Learning Management Systems" },
                { id: "KS2", name: "Data Governance" },
              ]
            : [{ id: "KS1", name: "Learning Management Systems" }],
      },
    );
    expect(match.termSource).toBe("lightcast");
    expect(match.terms.map((t) => [t.term, t.found])).toEqual([
      ["Learning Management Systems", true],
      ["Data Governance", false],
    ]);
    // The posting has headings and Lightcast gave the terms, so no posting read.
    expect(calls).not.toContain("matchPosting");
  });
});

describe("fixture postings", () => {
  it("every eval posting has qualifications the code can read", () => {
    const dir = join(process.cwd(), "scripts/resume-eval/postings");
    for (const file of readdirSync(dir)) {
      const reqs = requirementsFromPosting(readFileSync(join(dir, file), "utf8"));
      expect(reqs.filter((r) => r.kind === "minimum").length, file).toBeGreaterThanOrEqual(5);
      expect(reqs.filter((r) => r.kind === "preferred").length, file).toBeGreaterThanOrEqual(4);
    }
  });
});

function fakeMatch(levels: number[], total: number, readability = true) {
  return parseResumeMatch({
    version: 1,
    requirements: levels.map((level, i) => ({ id: `m${i + 1}`, kind: "minimum", text: `req ${i + 1}`, level })),
    readability: [{ id: "layout", label: "Reads in order", ok: readability, note: readability ? "" : "columns" }],
    parts: { readability: readability ? 5 : 4 },
    total,
  })!;
}

describe("evals", () => {
  it("reads pairs and round-trips the grades template", () => {
    const pairs = parsePairs([{ id: "chinh", posting: "p", resume: "r" }]);
    expect(pairs[0]).toMatchObject({ id: "chinh", title: "Untitled job", company: null });
    expect(() => parsePairs([{ id: "x" }])).toThrow(/posting and a resume/);
    const csv = gradesTemplate([{ pair: pairs[0], match: fakeMatch([3, 0], 55) }]);
    const filled = csv
      .replace("chinh,m1,req 1,3,", "chinh,m1,req 1,3,2")
      .replace("chinh,m2,req 2,0,", "chinh,m2,req 2,0,0")
      .replace("chinh,total,Your total out of 100,55,", "chinh,total,Your total out of 100,55,58");
    const grades = parseGradesCsv(filled);
    expect(grades).toHaveLength(3);
    expect(grades[2]).toMatchObject({ reqId: "total", level: 58 });
    expect(parseGradesCsv('pair_id,req_id,requirement,app_level,your_level\nx,m1,"Has a, comma",1,\n')[0]).toMatchObject({
      requirement: "Has a, comma",
      level: null,
    });
  });

  it("compares the app with the hand grades against the plan's bars", () => {
    const grades = parseGradesCsv(
      "pair_id,req_id,requirement,app_level,your_level\na,m1,,,2\na,m2,,,0\na,total,,,60\nb,m1,,,3\nb,m2,,,1\nb,total,,,90\n",
    );
    const runs = new Map([
      ["a", [fakeMatch([2, 0], 62), fakeMatch([2, 0], 64)]],
      ["b", [fakeMatch([1, 1], 70), fakeMatch([1, 1], 78)]],
    ]);
    const { bars, disagreements } = compareHand(grades, runs);
    const byLabel = Object.fromEntries(bars.map((b) => [b.label, b]));
    expect(byLabel["Total within 5 points of yours"]).toMatchObject({ value: 0.5, pass: false });
    expect(byLabel["Level the same as yours"]).toMatchObject({ value: 0.75, pass: true });
    expect(byLabel["Level within one of yours"]).toMatchObject({ value: 0.75, pass: false });
    expect(byLabel["Knockout banner agrees with yours"]).toMatchObject({ value: 1, pass: true });
    expect(byLabel["Reruns within 3 points"]).toMatchObject({ value: 0.5, pass: false });
    expect(disagreements).toEqual(["b m1: app 1, you 3 (req 1)", "b total: app 70, you 90", "b reruns: totals 70, 78"]);
  });

  it("checks the fit ladder", () => {
    const pass = ladderChecks({
      strong: fakeMatch([3, 3], 86),
      medium: fakeMatch([2, 1], 70),
      weak: fakeMatch([1, 0], 45),
      stuffed: fakeMatch([1, 0], 52),
      twocol: fakeMatch([3, 3], 85, false),
    });
    expect(pass.every((c) => c.pass)).toBe(true);
    const fail = ladderChecks({ strong: fakeMatch([3, 3], 76), medium: fakeMatch([2, 1], 70), weak: fakeMatch([1, 1], 65), stuffed: fakeMatch([1, 0], 80) });
    expect(fail.filter((c) => !c.pass).map((c) => c.label)).toEqual([
      "Strong fit scores 80 or more",
      "Medium at least 10 below strong",
      "Weak at least 10 below medium",
      "Weak shows the knockout banner",
      "Keywords alone can't beat strong",
    ]);
  });

  it("makes a two-column copy that the readability check catches", () => {
    const strong = Array.from({ length: 8 }, (_, i) => `- Led program ${i} that cut onboarding time from 9 to 6 weeks for 300 reps`).join("\n");
    const resume = `Sam Test\nsam@example.com\n\nExperience\nDirector, Enablement, Test Co (2019 to 2024)\n${strong}\n\nEducation\nBA, State University (2012)\n\nSkills\nLMS, SQL, coaching`;
    expect(readabilityChecks(resume, true).find((c) => c.id === "layout")!.ok).toBe(true);
    expect(readabilityChecks(asTwoColumns(resume), true).find((c) => c.id === "layout")!.ok).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { orderForStage, questionsByStage, questionsForStage, stageFor, STAGES } from "./stages";

const q = (theme: string) => ({ theme, question: theme });

describe("stageFor", () => {
  it("prefers the stage the user set", () => {
    expect(stageFor("hiring_manager", "recruiter")).toEqual({
      id: "hiring_manager",
      guessed: false,
    });
  });
  it("falls back to the timeline's guess, marked as a guess", () => {
    expect(stageFor(null, "hiring_manager")).toEqual({
      id: "hiring_manager",
      guessed: true,
    });
  });
  it("ignores an unknown stage and gives null with nothing to go on", () => {
    expect(stageFor("lunch", null)).toBeNull();
  });
});

describe("orderForStage", () => {
  const items = [q("conflict"), q("impact"), q("about_you"), q("success")];

  it("puts a recruiter screen's themes first, in its order", () => {
    expect(orderForStage(items, "recruiter").map((x) => x.theme)).toEqual([
      "about_you",
      "success",
      "impact",
      "conflict",
    ]);
  });
  it("changes nothing with no stage or another round", () => {
    expect(orderForStage(items, null)).toBe(items);
    expect(orderForStage(items, "other")).toBe(items);
  });
});

describe("questionsForStage", () => {
  it("keeps only the stage's themes when there are enough", () => {
    const items = [q("conflict"), q("impact"), q("about_you"), q("success")];
    expect(questionsForStage(items, "recruiter").map((x) => x.theme)).toEqual([
      "about_you",
      "success",
      "impact",
    ]);
  });
  it("keeps everything, stage first, when there are too few", () => {
    const items = [q("conflict"), q("about_you")];
    expect(questionsForStage(items, "recruiter").map((x) => x.theme)).toEqual([
      "about_you",
      "conflict",
    ]);
  });
});

it("lists every stage in the usual order", () => {
  expect(STAGES.map((s) => s.id)).toEqual([
    "recruiter",
    "hiring_manager",
    "panel",
    "final",
    "other",
  ]);
});

describe("stage tags from predict", () => {
  const t = (theme: string, stages: string[]) => ({ theme, question: `${theme}?`, stages });
  const items = [
    t("impact", ["hiring_manager", "recruiter"]),
    t("conflict", ["hiring_manager"]),
    t("about_you", ["recruiter", "hiring_manager"]),
    t("success", ["recruiter"]),
  ];

  it("puts questions whose main stage is this one first, then those that list it second", () => {
    expect(orderForStage(items, "recruiter").map((x) => x.theme)).toEqual([
      "about_you",
      "success",
      "impact",
      "conflict",
    ]);
  });

  it("uses the tags, not the themes, when the list has them", () => {
    expect(questionsForStage(items, "hiring_manager").map((x) => x.theme)).toEqual([
      "impact",
      "conflict",
      "about_you",
    ]);
  });

  it("places an untagged default question in a tagged list by its theme", () => {
    const withAi = [...items, { theme: "ai_use", question: "AI?" }];
    expect(questionsForStage(withAi, "recruiter").map((x) => x.theme)).toContain("ai_use");
  });
});

describe("questionsByStage", () => {
  const t = (theme: string, stages: string[]) => ({ theme, question: `${theme}?`, stages });

  it("lists each stage's tagged questions, main stage first, a question under every stage it names", () => {
    const items = [
      t("impact", ["hiring_manager", "recruiter"]),
      t("conflict", ["panel"]),
      t("about_you", ["recruiter", "hiring_manager", "panel", "final"]),
      t("ambiguity", ["final", "hiring_manager"]),
    ];
    const groups = Object.fromEntries(
      questionsByStage(items).map((g) => [g.stage, g.questions.map((x) => x.theme)]),
    );
    expect(groups).toEqual({
      recruiter: ["about_you", "impact"],
      hiring_manager: ["impact", "about_you", "ambiguity"],
      panel: ["conflict", "about_you"],
      final: ["ambiguity", "about_you"],
    });
  });

  it("groups an untagged list by each stage's themes", () => {
    const items = [q("conflict"), q("about_you"), q("prioritization")];
    const recruiter = questionsByStage(items).find((g) => g.stage === "recruiter");
    expect(recruiter?.questions.map((x) => x.theme)).toEqual(["about_you"]);
  });
});

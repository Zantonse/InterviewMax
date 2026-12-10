import Link from "next/link";
import { QuestionList } from "@/components/question-list";
import type { LikelyQuestion } from "@/lib/questions/content";
import { STAGE_GUIDES, questionsByStage } from "@/lib/stages/stages";
import type { RoundId } from "@/lib/bank/content";
import type { StoryRecord } from "@/lib/stories/data";
import { getToughQuestion, toughStoryType } from "@/lib/tough/questions";

// A target job's likely questions under each interview stage (Dec 8, Craig: "for each target job,
// list likely questions for each stage of the interview"): recruiter screen, hiring manager, peers
// and panel, final round. Each stage says what it checks, lists its questions with the story that
// answers them, and names the tough questions it tends to bring up. The next stage opens first;
// the rest are a tap away. No model call: the stage tags come from Predict.

// "Panel or loop" elsewhere; here the peers come first, since that's who's in the room.
const HEADINGS: Partial<Record<RoundId, string>> = { panel: "Peers and panel" };

export function StageQuestions({
  questions,
  stories,
  nextStage,
  aiAnswerHref,
}: {
  questions: LikelyQuestion[];
  stories: StoryRecord[];
  nextStage: RoundId | null;
  aiAnswerHref?: string;
}) {
  const groups = questionsByStage(questions);
  const open = groups.some((g) => g.stage === nextStage) ? nextStage : groups[0]?.stage;
  return (
    <div className="space-y-2" data-testid="stage-questions">
      {groups.map(({ stage, questions: list }) => {
        const guide = STAGE_GUIDES[stage];
        return (
          <details
            key={stage}
            open={stage === open}
            className="group rounded-2xl border border-ink-100"
            data-testid={`stage-${stage}`}
          >
            <summary className="flex cursor-pointer list-none items-baseline gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span
                aria-hidden
                className="text-xs text-ink-400 transition-transform group-open:rotate-90"
              >
                ▶
              </span>
              <span className="font-semibold text-slate-900">{HEADINGS[stage] ?? guide.label}</span>
              {stage === nextStage && (
                <span className="rounded-full bg-accent-100 px-2 py-0.5 text-xs font-medium text-accent-800">
                  Next
                </span>
              )}
              <span className="ml-auto text-sm tabular-nums text-slate-500">
                {list.length} {list.length === 1 ? "question" : "questions"}
              </span>
            </summary>
            <div className="px-4 pb-4">
              <p className="mb-3 text-sm text-slate-600">{guide.checks}</p>
              {list.length > 0 ? (
                <QuestionList questions={list} stories={stories} aiAnswerHref={aiAnswerHref} />
              ) : (
                <p className="text-sm text-slate-500">
                  None of this job&apos;s likely questions are tagged for this stage. Predict again
                  to fill it in.
                </p>
              )}
              <ToughLine stage={stage} stories={stories} />
            </div>
          </details>
        );
      })}
    </div>
  );
}

// The tough questions this stage tends to bring up, each linking to the user's answer or to where
// they write one.
function ToughLine({ stage, stories }: { stage: RoundId; stories: StoryRecord[] }) {
  const ids = STAGE_GUIDES[stage].tough.slice(0, 4);
  if (ids.length === 0) return null;
  return (
    <p className="mt-3 text-sm text-slate-600" data-testid={`stage-tough-${stage}`}>
      <span className="font-medium text-slate-800">Also expect: </span>
      {ids.map((id, i) => {
        const story = stories.find((s) => s.storyType === toughStoryType(id));
        return (
          <span key={id}>
            {i > 0 && " · "}
            <Link href={story ? `/tough-questions/${story.id}` : "/tough-questions"} className="link">
              {getToughQuestion(id)?.label}
            </Link>
            {!story && <span className="text-slate-400"> (no answer yet)</span>}
          </span>
        );
      })}
    </p>
  );
}

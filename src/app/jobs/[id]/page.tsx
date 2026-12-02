import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { AskedRecently, QuestionList } from "@/components/question-list";
import { forJob } from "@/lib/bank/content";
import { recentSharedQuestions } from "@/lib/bank/data";
import { StepDots } from "@/components/step-strip";
import { ReadinessCard } from "@/components/readiness";
import { questionReadiness } from "@/lib/jobs/readiness";
import { daysUntil, todayIn } from "@/lib/prep/plan";
import { headers } from "next/headers";
import { jobSteps } from "@/lib/guide/journey";
import { getJob, getJobsPrep, getResumeMatch } from "@/lib/jobs/data";
import { jobFolder } from "@/lib/jobs/folder";
import { currentItemIndex } from "@/lib/practice/content";
import { listPracticeSessionsSafely } from "@/lib/practice/data";
import { MAX_STORIES, changedStories, isFinishedStory } from "@/lib/resume/content";
import { bandFor, fingerprint, knockouts } from "@/lib/match/content";
import { builderStage, hasDraft } from "@/lib/stories/content";
import { listStories } from "@/lib/stories/data";
import { REQUIRED_STORY_TYPE_ID, getStoryType } from "@/lib/stories/story-types";
import { listTranscriptsForPrep } from "@/lib/transcripts/data";
import { caseQuestionsFor, withFieldStarters } from "@/lib/cases/content";
import { getUserFieldSafely } from "@/lib/field/data";
import { guessField } from "@/lib/field/fields";
import { getCurrentUser } from "@/lib/auth";
import { canUseCurriculum } from "@/lib/curriculum/access";
import { progress } from "@/lib/curriculum/content";
import { removeJob } from "../actions";
import {
  InterviewDateForm,
  JobOutcomeForm,
  LevelForm,
  NextStageForm,
  PendingButton,
  PredictForm,
} from "../forms";
import { outcomeSummary } from "@/lib/jobs/outcome";
import { roleTitles } from "@/lib/jobs/roles";
import { RolesCard } from "./roles-card";
import { AI_ANSWER_ID, getToughQuestion, missingPrompts, toughStoryType } from "@/lib/tough/questions";
import { startTough } from "../../tough-questions/actions";
import { AiAnswerPanel } from "./ai-answer-panel";
import { AskPanel } from "./ask-panel";
import { CasePanel } from "./case-panel";
import { ResumePanel } from "./resume-panel";
import { MatchPanel } from "./match-panel";
import { JobTabs } from "./job-tabs";
import { RESTORE_TAB } from "./tabs";
import { TailoredIntroPanel } from "./tailored-intro";
import { InterviewTimeline } from "./timeline";
import { buildTimeline } from "@/lib/transcripts/timeline";
import { STAGE_GUIDES, orderForStage, stageFor } from "@/lib/stages/stages";

export const metadata: Metadata = { title: "Target job · InterviewMax" };

// Predicting questions, suggesting questions to ask, writing About me or resume bullets for this job and removing a job (which reads the remaining jobs again) are model calls.
export const maxDuration = 120;

export default function JobPage({ params }: PageProps<"/jobs/[id]">) {
  return (
    <div className="flex flex-1 flex-col">
      <AppHeader />
      <main className="page">
        <Link href="/jobs" className="text-sm font-medium text-ink-800 hover:underline">
          ← Jobs
        </Link>
        <Suspense fallback={<div className="mt-8 h-64 animate-pulse rounded-3xl bg-white/80" />}>
          <JobContent params={params} />
        </Suspense>
      </main>
    </div>
  );
}

async function JobContent({ params }: { params: PageProps<"/jobs/[id]">["params"] }) {
  const { id } = await params;
  const [job, { overview, resume }, stories, rounds, transcripts, user, field, match] = await Promise.all([
    getJob(id),
    getJobsPrep(),
    listStories(),
    listPracticeSessionsSafely(id),
    listTranscriptsForPrep(),
    getCurrentUser(),
    getUserFieldSafely(),
    getResumeMatch(id),
  ]);
  if (!job) notFound();
  // Resume match: stale when the posting, or the profile resume it scored, changed since.
  const matched = match.value;
  const matchStale = Boolean(
    matched &&
      (matched.basis.posting !== fingerprint(job.description.trim()) ||
        (matched.basis.source === "profile" &&
          matched.basis.resume !== fingerprint((resume?.text ?? "").trim()))),
  );
  // Shared question bank: what other people were asked at this company lately.
  const askedRecently = forJob(await recentSharedQuestions(job.company), job.title);
  // This job's folder: the stories that answer its questions and its past interviews.
  const folder = jobFolder(job.likelyQuestions?.questions, stories);
  const interviews = transcripts.filter((t) => t.targetJobId === job.id);
  // Interview timeline: this job's rounds in order, from its transcripts and any at the company.
  const timeline = buildTimeline(job, transcripts);
  // The stage the brief, warm-up and practice prep for: the one set, else the timeline's guess.
  const stage = stageFor(job.nextStage, timeline.next.id);
  // Case and technical questions real interviewers asked, which no story answers.
  // Plus common ones for their field (a guessed field reads this job's title instead).
  const caseField = field.guessed ? (guessField([job.title]) ?? field.id) : field.id;
  const cases = withFieldStarters(caseQuestionsFor(job, transcripts), caseField);
  const read = overview?.jobs[job.id];
  // "Tell me about yourself": the drafted one if there is one (stories are newest first).
  const introType = getStoryType(REQUIRED_STORY_TYPE_ID);
  const intros = stories.filter((s) => s.storyType === REQUIRED_STORY_TYPE_ID);
  const intro = intros.find((s) => hasDraft(s.content)) ?? intros[0];
  const introReady = Boolean(intro && builderStage(intro.content, introType) !== "core");
  const steps = jobSteps({
    job,
    company: job.company || "this job",
    intro: intro && { content: intro.content, ready: introReady },
    stories,
    practiced: rounds.some((r) => r.finishedAt),
  });
  const lastRound = rounds[0];
  // How ready this job is: each likely question's best story level, and the days left.
  const readiness = questionReadiness(job.likelyQuestions?.questions, stories);
  const today = todayIn((await headers()).get("x-vercel-ip-timezone"));
  const daysLeft = job.interviewDate ? daysUntil(job.interviewDate, today) : null;
  // The stories the resume bullets read: the newest finished ones, as when they're written.
  const finished = stories
    .filter(isFinishedStory)
    .slice(0, MAX_STORIES)
    .map((s) => ({ id: s.id, draftWrittenAt: s.content.draft!.writtenAt }));
  // "How do you use AI in your work?": answered once, then shaped for this job.
  const aiQuestion = getToughQuestion(AI_ANSWER_ID)!;
  const aiStory = stories.find((s) => s.storyType === toughStoryType(AI_ANSWER_ID));
  const aiReady = Boolean(aiStory && missingPrompts(aiQuestion, aiStory.content.answers).length === 0);
  // Your pitch: About me for this job, how you use AI, resume bullets, questions to ask.
  const pitchDone = [
    intro?.content.tailored?.[job.id]?.draft,
    aiStory?.content.tough?.forJobs?.[job.id],
    job.resumeBullets,
    job.questionsToAsk?.questions.length,
  ].filter(Boolean).length;

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: RESTORE_TAB }} />
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
        {job.title}
        {job.company && <span className="font-semibold text-slate-600"> at {job.company}</span>}
      </h1>
      {job.otherRoles.length > 0 && (
        <p className="mt-1 text-sm text-slate-600" data-testid="job-other-roles">
          Also up for: {job.otherRoles.map((r) => r.title).join(" · ")}.{" "}
          <a href="#roles" className="font-semibold text-ink-800 hover:underline">
            How the roles differ
          </a>
        </p>
      )}
      {read?.summary && <p className="mt-2 max-w-2xl text-slate-600">{read.summary}</p>}
      <StepDots label={`Prep for ${job.title}`} steps={steps} />
      <JobTabs
        tabs={[
          { id: "overview", label: "Overview" },
          {
            id: "prep",
            label: "Questions & stories",
            note: folder.total ? `${folder.answered} of ${folder.total}` : undefined,
          },
          {
            id: "interviews",
            label: "Interviews",
            note: String(interviews.length),
          },
          { id: "pitch", label: "Pitch", note: `${pitchDone} of 4` },
        ]}
      />

      <div
        data-job-panel="overview"
        className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3"
        data-testid="job-panel-overview"
      >
        <div className="space-y-4 lg:col-span-2">
          {matched && (
            <p className="text-sm text-slate-600" data-testid="match-overview">
              <span className="font-semibold text-slate-900">Resume match {matched.total}/100</span>
              {", "}
              {knockouts(matched).length > 0
                ? `${knockouts(matched).length} minimum ${knockouts(matched).length === 1 ? "qualification" : "qualifications"} missing`
                : bandFor(matched.total).label.toLowerCase()}
              {matchStale ? " (resume or posting changed since)" : ""}.{" "}
              <a href="#resume-match" className="link">
                See it
              </a>
            </p>
          )}
          <ReadinessCard
            rows={readiness.rows}
            ready={readiness.ready}
            total={readiness.total}
            days={daysLeft !== null && daysLeft >= 0 ? daysLeft : null}
            stories={stories}
          />
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-ink-100 py-3"
            data-testid="job-brief"
          >
            <p className="min-w-0 flex-1 text-sm text-slate-600">
              <span className="font-semibold text-slate-900">Interview day?</span> Everything on
              one page{stage ? `, shaped for the ${STAGE_GUIDES[stage.id].label.toLowerCase()}` : ""}.
            </p>
            <Link
              href={`/jobs/${job.id}/brief`}
              className="btn-secondary"
            >
              Open the brief
            </Link>
            <Link
              href={`/jobs/${job.id}/warm-up`}
              className="text-sm link"
            >
              One-minute warm-up
            </Link>
          </div>
          {read && read.focus.length > 0 && (
            <section
              id="focus"
              className="scroll-mt-20 panel"
            >
              <h2 className="mb-4 text-sm font-semibold text-ink-800">
                What their interviewers will look for
              </h2>
              <ul className="list-disc space-y-1 pl-5 text-slate-700" data-testid="job-focus">
                {read.focus.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              {read.differs && <p className="mt-4 text-sm text-slate-600">{read.differs}</p>}
            </section>
          )}
          {job.otherRoles.length > 0 && <RolesCard job={job} />}
          {!read && (
            <section className="panel">
              <p className="text-slate-700">
                This posting hasn&apos;t been read yet. Read it from{" "}
                <Link href="/jobs" className="link">
                  Jobs
                </Link>
                .
              </p>
            </section>
          )}
          <details
            id="posting"
            className="scroll-mt-20 panel"
          >
            <summary className="cursor-pointer text-sm font-semibold text-ink-800">
              The posting
            </summary>
            <p className="mt-4 whitespace-pre-line text-slate-700">{job.description}</p>
          </details>
        </div>
        <div className="space-y-4">
          <section
            id="interview-date"
            className="scroll-mt-20 panel"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Interview date
            </h2>
            <InterviewDateForm jobId={job.id} date={job.interviewDate} />
          </section>
          <section
            id="next-stage"
            className="scroll-mt-20 panel"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Next stage
            </h2>
            <NextStageForm
              jobId={job.id}
              stage={job.nextStage}
              guessed={stage?.guessed ? stage.id : null}
            />
          </section>
          <section
            id="level"
            className="scroll-mt-20 panel"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Role level
            </h2>
            <LevelForm jobId={job.id} level={job.level} confirmed={job.levelConfirmed} />
            {job.otherRoles.length === 0 && !job.outcome && (
              <p className="mt-4 text-sm text-slate-600" data-testid="add-role-link">
                Up for more than one role{job.company ? ` at ${job.company}` : " here"}?{" "}
                <Link
                  href={`/jobs/new?to=${job.id}`}
                  className="font-semibold text-ink-800 hover:underline"
                >
                  Add a role
                </Link>{" "}
                to prep for them together, aimed at the highest.
              </p>
            )}
            {job.otherRoles.length > 0 && (
              <p className="mt-4 text-sm text-slate-600">
                This is the level of your main role, {job.title}.
              </p>
            )}
          </section>
          {canUseCurriculum(user.email) && (
            <section className="panel">
              <h2 className="mb-2 text-sm font-semibold text-ink-800">
                Curriculum <span className="font-medium normal-case text-slate-600">Beta</span>
              </h2>
              <p className="mb-3 text-sm text-slate-600">
                {job.curriculum
                  ? `${progress(job.curriculum.topics).known} of ${job.curriculum.topics.length} topics known.`
                  : "The topics to know for this job's interviews."}
              </p>
              <Link
                href={`/jobs/${job.id}/curriculum`}
                className="text-sm link"
              >
                Open the curriculum
              </Link>
            </section>
          )}
          {!resume && job.likelyQuestions && (
            <section
              className="rounded-3xl bg-ink-50 p-6 ring-1 ring-ink-800/10"
              data-testid="offer-resume"
            >
              <h2 className="mb-2 text-sm font-semibold text-ink-800">
                Optional: add your resume
              </h2>
              <p className="text-sm text-slate-700">
                See what your history already shows for this job.
              </p>
              <Link
                href="/jobs"
                className="mt-3 inline-block text-sm link"
              >
                Add your resume
              </Link>
            </section>
          )}
          <form action={removeJob}>
            <input type="hidden" name="jobId" value={job.id} />
            <PendingButton
              pendingText="Removing…"
              className="text-sm font-medium text-slate-600 hover:text-red-700"
            >
              Remove this job
            </PendingButton>
          </form>
        </div>
      </div>

      <div
        data-job-panel="prep"
        className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3"
        data-testid="job-panel-prep"
      >
        <div className="space-y-4 lg:col-span-2">
          <section
            id="questions"
            className="scroll-mt-20 panel"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Likely questions
            </h2>
            {job.likelyQuestions ? (
              <>
                <p className="mb-4 text-sm text-slate-600">
                  {stage && STAGE_GUIDES[stage.id].themes.length > 0
                    ? `What the ${STAGE_GUIDES[stage.id].label.toLowerCase()} asks first, then the rest.`
                    : "Most likely first."}{" "}
                  Each one points to the story that answers it, or the one to build.
                </p>
                {stage &&
                  STAGE_GUIDES[stage.id].themes.length > 0 &&
                  !job.likelyQuestions.questions.some((q) => q.stages?.length) && (
                    <p className="mb-4 text-sm text-slate-500" data-testid="predict-for-stages">
                      Predict again to see which stage asks each question.
                    </p>
                  )}
                <QuestionList
                  questions={orderForStage(job.likelyQuestions.questions, stage?.id ?? null)}
                  stories={stories}
                  aiAnswerHref="#ai-answer"
                />
              </>
            ) : (
              <p className="mb-4 text-slate-600">
                The behavioral questions this job is most likely to ask, predicted from the posting and
                any interview reports or team notes you paste, each matched to your stories.
              </p>
            )}
            {askedRecently.length > 0 && (
              <AskedRecently
                questions={askedRecently}
                company={job.company ?? ""}
                stories={stories}
              />
            )}
            <div className="mt-4">
              <PredictForm
                jobId={job.id}
                reports={job.interviewReports}
                predicted={Boolean(job.likelyQuestions)}
              />
            </div>
          </section>
          <section
            id="stories"
            className="scroll-mt-20 panel"
            data-testid="job-stories"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Stories for this job
            </h2>
            {folder.stories.length > 0 ? (
              <>
                <p className="mb-4 text-sm text-slate-600">
                  The stories that answer this job&apos;s likely questions.
                  {folder.toBuild > 0 &&
                    ` ${folder.toBuild} ${folder.toBuild === 1 ? "question still needs" : "questions still need"} a story: see Likely questions.`}
                </p>
                <ul className="space-y-3">
                  {folder.stories.map((s) => (
                    <li
                      key={s.storyId}
                      className="rounded-2xl bg-ink-50 px-4 py-3"
                    >
                      <Link
                        href={`/stories/${s.storyId}`}
                        className="font-semibold text-ink-800 hover:underline"
                      >
                        {s.title}
                      </Link>
                      {!s.drafted && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                          In progress
                        </span>
                      )}
                      <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
                        {s.questions.map((q) => (
                          <li key={q}>Answers: {q}</li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-slate-600">
                {job.likelyQuestions
                  ? "None of your stories answers this job's likely questions yet. Each question above links to the story to build."
                  : "Once this job's questions are predicted, the stories that answer them show up here."}
              </p>
            )}
          </section>
          <section
            id="cases"
            className="scroll-mt-20 panel"
            data-testid="job-cases"
          >
            <h2 className="mb-2 text-sm font-semibold text-ink-800">
              Case and technical questions
            </h2>
            <p className="mb-4 text-sm text-slate-600">
              The questions no story answers: a business problem to reason through, a check on a
              tool, or for designers a portfolio walkthrough or design critique. These are the ones
              your interviewers asked, plus common ones for your field. Practice each with its
              frame.
            </p>
            <CasePanel jobId={job.id} questions={cases} />
          </section>
        </div>
        <div className="space-y-4">
          {job.likelyQuestions && (
            <section
              id="practice"
              className="scroll-mt-20 panel"
              data-testid="job-practice"
            >
              <h2 className="mb-2 text-sm font-semibold text-ink-800">
                Practice out loud
              </h2>
              <p className="mb-4 text-sm text-slate-600">
                Answer five of these questions out loud, weakest first. The interviewer follows up
                on what&apos;s thin, and you get feedback on each answer and how long it took.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={
                    lastRound && currentItemIndex(lastRound.items) >= 0
                      ? `/practice/${lastRound.id}`
                      : `/jobs/${job.id}/practice`
                  }
                  className="rounded-xl bg-ink-800 px-4 py-2.5 font-semibold text-white transition hover:bg-ink-900"
                >
                  {lastRound && currentItemIndex(lastRound.items) >= 0
                    ? "Carry on practicing"
                    : lastRound
                      ? "Practice another round"
                      : "Start practicing"}
                </Link>
                {lastRound && (
                  <Link
                    href={`/jobs/${job.id}/practice`}
                    className="text-sm link"
                  >
                    Rounds ({rounds.length})
                  </Link>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      <div
        data-job-panel="interviews"
        className="mt-6 max-w-4xl space-y-4"
        data-testid="job-panel-interviews"
      >
        <section
          id="outcome"
          className="scroll-mt-20 panel"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Interview process
          </h2>
          {job.outcome ? (
            <p
              className={`mb-4 font-semibold ${
                job.outcome === "offer" ? "text-emerald-800" : "text-slate-900"
              }`}
              data-testid="job-outcome"
            >
              Finished: {outcomeSummary(job)}
              {job.finishedOn && (
                <span className="block text-sm font-normal text-slate-600">
                  on {job.finishedOn}
                </span>
              )}
            </p>
          ) : (
            <p className="mb-4 text-sm text-slate-600">
              When the interviews here are over, mark how it went and the round you reached.
              Finished jobs stay here but don&apos;t count toward your job limit.
            </p>
          )}
          <JobOutcomeForm
            // A saved change remounts the form, so it closes back to the summary.
            key={`${job.outcome}-${job.roundReached}-${job.roundName}-${job.finishedOn}-${job.offeredRole}`}
            jobId={job.id}
            outcome={job.outcome}
            roundReached={job.roundReached}
            roundName={job.roundName}
            finishedOn={job.finishedOn}
            roles={job.otherRoles.length > 0 ? roleTitles(job) : []}
            offeredRole={job.offeredRole}
          />
        </section>
        <InterviewTimeline
          jobId={job.id}
          timeline={timeline}
          finished={job.outcome ? outcomeSummary(job) : null}
        />
        <section
          id="past-interviews"
          className="scroll-mt-20 panel"
          data-testid="job-interviews"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Past interviews for this job
          </h2>
          {interviews.length > 0 ? (
            <ul className="mb-4 space-y-2">
              {interviews.map((t) => (
                <li key={t.id}>
                  <Link
                    href={`/transcripts/${t.id}`}
                    className="font-semibold text-ink-800 hover:underline"
                  >
                    {t.title}
                  </Link>
                  <span className="ml-2 text-sm text-slate-600">
                    {t.analysis ? `${t.analysis.asked.length} questions asked` : "Not reviewed yet"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-slate-600">
              Had a round for this job already? Add its transcript: questions they asked you before
              go to the top of your likely questions.
            </p>
          )}
          <Link
            href={`/transcripts?job=${job.id}`}
            className="text-sm link"
          >
            Add an interview for this job
          </Link>
        </section>
      </div>

      <div
        data-job-panel="pitch"
        className="mt-6 max-w-4xl space-y-4"
        data-testid="job-panel-pitch"
      >
        <section id="resume-match" className="scroll-mt-20 panel">
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Resume match for {job.company || "this job"}
          </h2>
          <MatchPanel
            jobId={job.id}
            initial={matched}
            ready={match.ready}
            hasResume={Boolean(resume?.text)}
            hasPosting={Boolean(job.description.trim())}
            stale={matchStale}
          />
        </section>
        <section
          id="about-me"
          className="scroll-mt-20 panel"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Tell me about yourself, for {job.company || "this job"}
          </h2>
          <p className="mb-4 text-sm text-slate-600">
            Start from the company. Your reason for wanting this job decides which one result to
            lead with. Three beats (who you are, one proof point, why here) in under 90 seconds.
          </p>
          {introReady && intro ? (
            <TailoredIntroPanel
              jobId={job.id}
              company={job.company || "this company"}
              initial={intro.content.tailored?.[job.id]}
            />
          ) : (
            <p className="text-slate-600">
              First, answer a few questions about your career in{" "}
              <Link
                href={intro ? `/stories/${intro.id}` : "/stories/new"}
                className="font-semibold text-ink-800 underline"
              >
                Tell me about yourself
              </Link>
              . Then come back here to shape it for this job.
            </p>
          )}
        </section>
        <section
          id="ai-answer"
          className="scroll-mt-20 panel"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            How you use AI, for {job.company || "this job"}
          </h2>
          <p className="mb-4 text-sm text-slate-600">
            &ldquo;How do you use AI in your work?&rdquo; now comes up in almost every interview.
            Interviewers listen for judgment: what you use it for, one real example, how you check
            its work, and where you keep it out. About a minute.
          </p>
          {aiStory && aiReady ? (
            <AiAnswerPanel
              jobId={job.id}
              company={job.company || "this company"}
              storyId={aiStory.id}
              initialContent={aiStory.content}
            />
          ) : aiStory ? (
            <p className="text-slate-600">
              First, finish the questions about how you really use AI in{" "}
              <Link
                href={`/tough-questions/${aiStory.id}`}
                className="font-semibold text-ink-800 underline"
              >
                How do you use AI in your work?
              </Link>
              . Then come back here to shape it for this job.
            </p>
          ) : (
            <form action={startTough} className="flex flex-col items-start gap-3">
              <p className="text-slate-600">
                First, answer a few short questions about how you really use AI: your tools, one
                example, and how you check its work. Then come back here to shape it for this job.
              </p>
              <input type="hidden" name="question" value={AI_ANSWER_ID} />
              <input type="hidden" name="jobId" value={job.id} />
              <PendingButton
                pendingText="Opening…"
                className="rounded-xl bg-ink-900 px-4 py-2.5 font-semibold text-white transition hover:bg-ink-950 disabled:opacity-60"
              >
                Answer the questions
              </PendingButton>
            </form>
          )}
        </section>
        <section
          id="resume"
          className="scroll-mt-20 panel"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Resume bullets for this job
          </h2>
          <p className="mb-4 text-sm text-slate-600">
            Your stories, turned into bullets for the resume you already have: what you did and what
            came of it, best fit for this job first. Every number comes from your own answers, so
            your resume and your interview tell the same story.
          </p>
          <ResumePanel
            jobId={job.id}
            initial={job.resumeBullets}
            finishedCount={finished.length}
            changedCount={job.resumeBullets ? changedStories(job.resumeBullets, finished) : 0}
          />
        </section>
        <section
          id="ask"
          className="scroll-mt-20 panel"
        >
          <h2 className="mb-2 text-sm font-semibold text-ink-800">
            Questions to ask them
          </h2>
          <p className="mb-4 text-sm text-slate-600">
            Every interview ends with &ldquo;Any questions for us?&rdquo;. Questions drawn from this
            posting show you&apos;ve done the work. Save the ones you like and they go in your
            brief.
          </p>
          <AskPanel jobId={job.id} initial={job.questionsToAsk} />
        </section>
      </div>
    </>
  );
}

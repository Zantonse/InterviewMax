import "server-only";
import { generateForStep } from "@/lib/ai";
import { getJob, getJobsPrep, getResumeMatch, saveResumeMatch } from "@/lib/jobs/data";
import { MAX_TAILORED_LENGTH, type ResumeMatch } from "./content";
import { extractSkills } from "./lightcast";
import { MatchError, runMatch } from "./score";

// Scores the user's resume against one target job and saves the result on the job.
// version: "profile" scores the resume on their profile; "tailored" scores text pasted for this
// job only; "same" rescores whichever was scored last.
export async function scoreResumeForJob(
  jobId: string,
  version: { kind: "profile" } | { kind: "tailored"; text: string } | { kind: "same" },
): Promise<ResumeMatch> {
  const [job, { resume }, saved] = await Promise.all([
    getJob(jobId),
    getJobsPrep(),
    getResumeMatch(jobId),
  ]);
  if (!job) throw new MatchError("Job not found.");
  if (!saved.ready) throw new MatchError("Resume match isn't switched on yet. Try again later.");

  const previous = saved.value;
  const kind =
    version.kind === "same" ? (previous?.basis.source === "tailored" ? "tailored" : "profile") : version.kind;
  const tailoredText = (
    version.kind === "tailored" ? version.text : kind === "tailored" ? (previous?.tailoredText ?? "") : ""
  )
    .trim()
    .slice(0, MAX_TAILORED_LENGTH);
  if (kind === "tailored" && tailoredText.split(/\s+/).length < 50) {
    throw new MatchError("Paste the whole resume for this job: that looks too short to score.");
  }
  const text = kind === "tailored" ? tailoredText : (resume?.text ?? "");
  if (!text.trim()) throw new MatchError("Add your resume on the Jobs page first.");

  const value = await runMatch(
    {
      title: job.title,
      company: job.company,
      posting: job.description,
      resume: text,
      fromFile: kind === "profile" && Boolean(resume?.fileName),
      source: kind,
      tailoredText: kind === "tailored" ? tailoredText : "",
      previousTotal: previous ? previous.total : null,
    },
    {
      generate: async (step, input) => {
        const result = await generateForStep(step, input);
        return { text: result.text, model: result.model };
      },
      extractSkills,
    },
  );
  await saveResumeMatch(job.id, value);
  return value;
}

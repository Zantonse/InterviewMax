"use server";

import { unstable_rethrow } from "next/navigation";
import { ModelError } from "@/lib/ai";
import { scoreResumeForJob } from "@/lib/match/build";
import type { ResumeMatch } from "@/lib/match/content";
import { MatchError } from "@/lib/match/score";
import { trackEvent } from "@/lib/usage/track";

export type MatchResult = { ok: true; value: ResumeMatch } | { ok: false; error: string };

// Scores the resume against this job's posting (two model calls at most).
export async function scoreResume(
  jobId: string,
  version: "profile" | "same" | { tailored: string },
): Promise<MatchResult> {
  try {
    const value = await scoreResumeForJob(
      String(jobId),
      typeof version === "object"
        ? { kind: "tailored", text: String(version.tailored ?? "") }
        : version === "profile"
          ? { kind: "profile" }
          : { kind: "same" },
    );
    await trackEvent("resume_scored");
    return { ok: true, value };
  } catch (err) {
    unstable_rethrow(err);
    console.error("Resume match: scoring failed", err);
    if (err instanceof MatchError) return { ok: false, error: err.message };
    if (err instanceof ModelError) {
      return { ok: false, error: "The scorer didn't respond. Try again in a moment." };
    }
    return { ok: false, error: "Something went wrong scoring your resume. Try again." };
  }
}

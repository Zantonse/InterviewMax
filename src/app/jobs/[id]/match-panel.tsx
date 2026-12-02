"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { LevelMeter } from "@/components/level-meter";
import {
  MAX_TAILORED_LENGTH,
  PARTS,
  bandFor,
  knockouts,
  levelLabel,
  type FixKind,
  type RequirementResult,
  type ResumeMatch,
} from "@/lib/match/content";
import { scoreResume } from "./match-actions";

// Resume match: the resume scored against this job's posting the way a recruiter screening in an
// ATS would read it. The total, the knockout flag, each qualification with the resume line it
// rests on and a fix, then keywords, readability and the lines to check yourself.

const FIX_LEAD: Record<FixKind, string> = {
  none: "",
  reword: "Reword",
  add: "If it's true, add it",
  gap: "Real gap",
};

export function MatchPanel({
  jobId,
  initial,
  ready,
  hasResume,
  hasPosting,
  stale,
}: {
  jobId: string;
  initial: ResumeMatch | null;
  // False until the resume_match column exists in the database.
  ready: boolean;
  hasResume: boolean;
  hasPosting: boolean;
  // The resume or the posting changed since the saved score.
  stale: boolean;
}) {
  const [match, setMatch] = useState<ResumeMatch | null>(initial);
  const [isStale, setStale] = useState(stale);
  const [error, setError] = useState<string | null>(null);
  const [tailored, setTailored] = useState(initial?.tailoredText ?? "");
  const [pasting, setPasting] = useState(false);
  const [scoring, startScoring] = useTransition();

  function score(version: "profile" | "same" | { tailored: string }) {
    setError(null);
    startScoring(async () => {
      const result = await scoreResume(jobId, version);
      if (result.ok) {
        setMatch(result.value);
        setStale(false);
        setPasting(false);
      } else setError(result.error);
    });
  }

  if (!ready) {
    return (
      <p className="text-slate-600" data-testid="match-panel">
        Resume match isn&apos;t switched on yet. Check back soon.
      </p>
    );
  }
  if (!hasPosting) {
    return (
      <p className="text-slate-600" data-testid="match-panel">
        Save the job posting on the{" "}
        <a href="#posting" className="font-semibold text-ink-800 underline">
          Overview tab
        </a>{" "}
        first: the score reads its qualifications.
      </p>
    );
  }

  const busy = scoring ? "opacity-60" : "";
  const pasteBox = (
    <div className="flex flex-col gap-2" data-testid="match-paste">
      <label htmlFor={`tailored-${jobId}`} className="text-sm font-semibold text-slate-900">
        Paste the version of your resume you&apos;ll send for this job
      </label>
      <textarea
        id={`tailored-${jobId}`}
        value={tailored}
        onChange={(e) => setTailored(e.target.value.slice(0, MAX_TAILORED_LENGTH))}
        rows={8}
        className="w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-slate-900"
        placeholder="The whole resume, as text."
      />
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => score({ tailored })}
          disabled={scoring || !tailored.trim()}
          className="btn-primary"
        >
          {scoring ? "Scoring…" : "Score this version"}
        </button>
        <button type="button" onClick={() => setPasting(false)} className="text-sm link">
          Cancel
        </button>
      </div>
    </div>
  );

  if (!match) {
    return (
      <div className="flex flex-col items-start gap-3" data-testid="match-panel">
        <p className="text-slate-600">
          See your resume the way a recruiter screening in an ATS would: which minimum
          qualifications it clearly meets, the posting&apos;s keywords it has, and what to fix
          before you apply.
        </p>
        {pasting ? (
          pasteBox
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {hasResume ? (
              <button
                type="button"
                onClick={() => score("profile")}
                disabled={scoring}
                className="btn-primary"
                data-testid="match-score"
              >
                {scoring ? "Scoring… (about 30 seconds)" : "Score my resume"}
              </button>
            ) : (
              <Link href="/jobs" className="btn-primary">
                Add your resume
              </Link>
            )}
            <button type="button" onClick={() => setPasting(true)} className="text-sm link">
              Or paste a version for this job
            </button>
          </div>
        )}
        {error && <p className="text-sm text-rose-700">{error}</p>}
      </div>
    );
  }

  const band = bandFor(match.total);
  const out = knockouts(match);
  const minimum = match.requirements.filter((r) => r.kind === "minimum");
  const preferred = match.requirements.filter((r) => r.kind === "preferred");
  const found = match.terms.filter((t) => t.found);
  const missing = match.terms.filter((t) => !t.found);
  const delta = match.previousTotal === null ? null : match.total - match.previousTotal;

  return (
    <div className={`flex flex-col gap-6 ${busy}`} data-testid="match-panel">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <p className="flex items-baseline gap-1" data-testid="match-total">
          <span className="text-5xl font-semibold tracking-tight text-slate-900">{match.total}</span>
          <span className="text-lg text-slate-500">/ 100</span>
        </p>
        <div className="pb-1">
          <p className="font-semibold text-slate-900" data-testid="match-band">
            {band.label}
          </p>
          <p className="text-sm text-slate-600">
            {match.basis.source === "tailored" ? "The version you pasted" : "Your profile resume"}
            {delta !== null && delta !== 0
              ? `, ${delta > 0 ? "up" : "down"} ${Math.abs(delta)} from ${match.previousTotal}`
              : ""}
            .
          </p>
        </div>
      </div>

      {out.length > 0 && (
        <div
          className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-900 ring-1 ring-rose-200"
          data-testid="match-knockout"
        >
          <p className="font-semibold">Likely screened out</p>
          <p className="mt-1">
            {out.length === 1 ? "One minimum qualification isn't" : `${out.length} minimum qualifications aren't`}{" "}
            in your resume. A screener usually stops here, whatever the total. Fix{" "}
            {out.length === 1 ? "it" : "these"} first: {out.map((r) => shorten(r.text)).join("; ")}.
          </p>
        </div>
      )}

      {isStale && (
        <p className="text-sm text-amber-800" data-testid="match-stale">
          Your resume or the posting changed since this score.{" "}
          <button type="button" onClick={() => score("same")} className="font-semibold underline">
            Rescore
          </button>
        </p>
      )}

      <ul className="flex flex-col gap-2" data-testid="match-parts">
        {PARTS.map((p) => {
          const value = match.parts[p.id];
          return (
            <li key={p.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[14rem_1fr_4.5rem]">
              <span className="text-sm text-slate-700">{p.label}</span>
              <span className="order-3 col-span-2 h-1.5 rounded-full bg-ink-100 sm:order-none sm:col-span-1">
                <span
                  className="block h-1.5 rounded-full bg-ink-800"
                  style={{ width: `${Math.min(100, (value / p.points) * 100)}%` }}
                />
              </span>
              <span className="text-right text-sm tabular-nums text-slate-900">
                {format(value)} / {p.points}
              </span>
            </li>
          );
        })}
      </ul>

      <RequirementList title="Minimum qualifications" rows={minimum} testId="match-minimum" />
      {preferred.length > 0 && (
        <RequirementList title="Preferred qualifications" rows={preferred} testId="match-preferred" />
      )}

      <section data-testid="match-keywords">
        <h3 className="text-sm font-semibold text-slate-900">
          Keywords: {found.length} of {match.terms.length} found
        </h3>
        {found.length > 0 && (
          <p className="mt-2 text-sm text-slate-700">
            {found.map((t, i) => (
              <span key={t.term}>
                {i > 0 && " · "}
                {t.term}
                {t.via && <span className="text-slate-500"> (as {t.via})</span>}
              </span>
            ))}
          </p>
        )}
        {missing.length > 0 && (
          <>
            <p className="mt-3 text-sm text-slate-700">
              <span className="font-semibold text-slate-900">Missing: </span>
              {missing.map((t) => t.term).join(" · ")}
            </p>
            {missing.some((t) => t.line) && (
              <ul className="mt-2 flex flex-col gap-1 text-sm text-slate-600">
                {missing
                  .filter((t) => t.line)
                  .map((t) => (
                    <li key={t.term}>
                      If you can honestly claim{" "}
                      <span className="font-medium text-slate-900">{t.term}</span>, it fits in
                      &ldquo;{shorten(t.line)}&rdquo;.
                    </li>
                  ))}
              </ul>
            )}
          </>
        )}
        {match.termSource === "lightcast" && (
          <p className="mt-2 text-xs text-slate-500">Skills data from Lightcast.</p>
        )}
      </section>

      <section data-testid="match-readability">
        <h3 className="text-sm font-semibold text-slate-900">Readability for an ATS</h3>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {match.readability.map((c) => (
            <li key={c.id} className="text-slate-700">
              <span className={c.ok ? "text-emerald-700" : "text-rose-700"} aria-hidden="true">
                {c.ok ? "✓" : "✗"}
              </span>{" "}
              <span className="sr-only">{c.ok ? "Passes:" : "Fix:"}</span>
              {c.label}
              {c.note && <span className="text-slate-600">. {c.note}</span>}
            </li>
          ))}
        </ul>
      </section>

      {match.checkYourself.length > 0 && (
        <section data-testid="match-check-yourself">
          <h3 className="text-sm font-semibold text-slate-900">Check yourself</h3>
          <p className="mt-1 text-sm text-slate-600">
            A resume rarely settles these, so they aren&apos;t scored. The application form usually
            asks.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
            {match.checkYourself.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {pasting ? (
        pasteBox
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-ink-100 pt-4">
          <button
            type="button"
            onClick={() => score("same")}
            disabled={scoring}
            className="btn-secondary"
            data-testid="match-rescore"
          >
            {scoring ? "Scoring…" : "Rescore"}
          </button>
          <button type="button" onClick={() => setPasting(true)} className="text-sm link">
            {match.basis.source === "tailored" ? "Edit the pasted version" : "Paste a version for this job"}
          </button>
          {match.basis.source === "tailored" && hasResume && (
            <button type="button" onClick={() => score("profile")} disabled={scoring} className="text-sm link">
              Score my profile resume instead
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className="text-xs text-slate-500">
        How a recruiter screening in an ATS would read this resume. Most ATS don&apos;t reject on a
        score: missing minimums and the application&apos;s screening questions are what screen
        people out. Nothing here changes your stories or About me.
      </p>
    </div>
  );
}

function RequirementList({
  title,
  rows,
  testId,
}: {
  title: string;
  rows: RequirementResult[];
  testId: string;
}) {
  const points = rows.reduce((s, r) => s + r.level, 0);
  return (
    <section data-testid={testId}>
      <h3 className="text-sm font-semibold text-slate-900">
        {title}: {points} of {rows.length * 3} evidence points
      </h3>
      {rows.some((r) => r.inferred) && (
        <p className="mt-1 text-xs text-slate-500">
          This posting has no qualifications headings, so these were picked out of it.
        </p>
      )}
      <ul className="mt-2 divide-y divide-ink-100">
        {rows.map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <p className="text-slate-900">{r.text}</p>
              <p
                className={`flex shrink-0 items-center gap-2 text-sm ${r.level === 0 ? "font-semibold text-rose-700" : "text-slate-700"}`}
              >
                <LevelMeter level={r.level} />
                {levelLabel(r.level)}
              </p>
            </div>
            {r.quote && (
              <p className="mt-1 text-sm text-slate-600">
                Your line: &ldquo;{shorten(r.quote, 220)}&rdquo;
              </p>
            )}
            {r.fix && (
              <p className="mt-1 text-sm text-slate-800">
                <span className="font-semibold">{FIX_LEAD[r.fixKind]}:</span> {r.fix}
              </p>
            )}
            {r.note && <p className="mt-1 text-xs text-amber-800">{r.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function shorten(text: string, max = 90): string {
  return text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : text;
}

function format(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

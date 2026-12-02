-- Resume match (Dec 2): an ATS-style score of the user's resume against one target job's posting,
-- with the rating, quoted resume line and fix for each qualification. Kept on the job's row, which
-- row-level security already limits to its owner, so no new table or policy. Also counts
-- resume_scored in usage events. Safe to run more than once.

alter table public.target_jobs add column if not exists resume_match jsonb;

alter table public.usage_events drop constraint if exists usage_events_event_check;
alter table public.usage_events add constraint usage_events_event_check check (event in (
  'sign_up', 'assessment_done', 'job_added', 'likely_questions_shown', 'story_finder_used',
  'story_started', 'story_told', 'story_finished', 'story_graded', 'about_me_finished',
  'prep_plan_set', 'transcript_added', 'practice_started', 'practice_answered',
  'tough_question_started', 'about_me_tailored', 'questions_to_ask_made', 'resume_bullets_made',
  'brief_opened', 'warm_up_opened', 'profile_opened', 'questions_shared',
  'screen_practice_started', 'tough_drill_started', 'curriculum_made', 'job_finished',
  'ai_answer_for_job', 'job_role_added', 'story_level_2', 'story_level_3', 'resume_scored'
));

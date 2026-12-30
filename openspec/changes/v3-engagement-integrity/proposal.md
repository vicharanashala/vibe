# Engagement tracking and report (v3)

## Why
Gives the `engagement-integrity` backend change a signal source and a readable report.

## What changes
- Tracker hook in strict-mode lessons and quizzes. Study mode stays untracked.
- Report page at `/engagement/$sessionId`.
- Off unless `VITE_ENGAGEMENT_TRACKING=true`.

## Depends on
The separate backend change `engagement-integrity`.

## Out of scope
A link to the report, a session list, and learner disclosure text. Disclosure is required before enabling this for real learners.

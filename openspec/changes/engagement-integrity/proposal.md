# Engagement and integrity analytics (backend)

## Why
Learners and instructors cannot see how attention went during a lesson, or why a session looks unusual. A score is only fair if every deduction is explained.

## What changes
- New `engagement` module: store session events, return a score, breakdown and timeline.
- Owners and course staff can read a session; only the owner can write it.
- Events expire after 90 days.

## Out of scope
Ejection or grading decisions, camera or audio analysis, session lists and course-wide reports, cohort-aware staff access.

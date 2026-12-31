# Proposal

## Why

Instructors can already switch study mode (#1502) and strict mode (#1623) on or off for modules, sections and items, but not for a whole course, and the two switches were built separately: Studio shows two submenus, nothing stops a lesson ending up in neither mode, the v3 student app ignores the strict-mode switch, and quizzes can't be used in study mode at all. Instructors want to choose per course, and per module, section and item (videos, articles, quizzes and other lessons), whether it is offered in study mode, strict mode or both, with both as the default, in the simplest model for instructors and students.

## What Changes

- **Course mode (confirmed).** One course-version setting, `courseMode: 'both' | 'strict' | 'study'`, missing = `both`, no migration. Instructors set it in Studio's course settings next to linear progression and seek forward. `strict` or `study` is a hard override: the whole course is that one mode, and module, section and item settings are kept but ignored until the course returns to `both`.
- **One "Available in" control per module, section and item (confirmed).** Choices: "Same as <parent> (currently X)", "Both modes", "Study mode only", "Strict mode only", stored on the existing two settings (inherit = both unset; both = on/on; study only = study on, strict off; strict only = study off, strict on). A new combined endpoint saves both values at once. The old per-mode endpoints stay. The UI never offers "neither".
- **At least one mode.** As a safety net for direct API calls and the old endpoints, the backend refuses (409 `NO_MODE_AVAILABLE`) any change that would leave a module, section or item resolved to neither mode. Legacy no-mode content is reported, not changed.
- **Practice quizzes in study mode (confirmed).** In study mode a quiz is a practice quiz: graded, with score, answers and explanations shown exactly as the quiz's own after-submission settings allow (same quiz, same behaviour). It never uses a strict attempt and never writes or reads `quiz_attempts`, `quiz_submission_results`, `user_quiz_metrics`, progress, watch time, enrollment percentages, completion, leaderboards, certificates or HP. Practice results are stored separately as study results.
- **BREAKING (study-mode API):** a study-mode read of a quiz no longer fails with `STUDY_MODE_QUIZ` when study mode is allowed for it; it returns the quiz so it can be practised. The old frontend never makes that request.
- **Study and strict numbers stay separate (confirmed).** Study progress = lessons available in study mode that were studied or practised in study mode, or completed in strict mode, over all lessons available in study mode (now including quizzes; release note: some students' study % will drop). Strict progress = strict completions only, over lessons in strict mode.
- **v3 student app (confirmed behaviour):** the mode picker appears only when the course mode is `both`; "Study mode only" / "Strict mode only" badges in the outline; Previous/Next, Continue and next-lesson skip lessons outside the current mode; a strict link to a study-only lesson shows a short notice with one "Open in study mode" button. Quizzes reappear in study mode as practice. Strict and study numbers are labelled separately on the course page, cards and the Studio People tab.
- **Old frontend:** keeps working unchanged against the new backend; an optional small follow-up names the course in its notices.
- **Supersedes `study-mode-hide-quizzes`**, which hid quizzes in study mode. Archive it first, then this change removes that requirement.

Delivery: a backend PR deployed first, then a v3 PR built on the regenerated `@vibe/api` schema that does not touch `backend/`.

## Capabilities

### New Capabilities
- `backend/strict-mode`: course mode, the strict-mode setting on modules, sections and items, how they resolve, and their effect on strict progress, sequencing and completion (documents #1623, which had no spec).
- `backend/practice-quizzes`: study-mode practice attempts on quizzes, graded and stored apart from every strict-mode record.
- `v3/practice-quizzes`: how the v3 student app runs a practice quiz in study mode and shows practice results apart from strict quiz results.

### Modified Capabilities
- `backend/study-mode`: course-mode override, the combined availability endpoint, the at-least-one-mode rule, and study reads of quizzes are allowed.
- `backend/study-progress`: quizzes count through practice, study and strict denominators spelled out, strict completions keep counting towards study progress even after a lesson leaves strict mode.
- `v3/study-mode`: mode picker only for both-modes courses, lessons outside the current mode, the Studio course mode setting and single "Available in" control (replaces the study-mode switches), quizzes in study mode (replaces "Quizzes are strict-mode only").
- `v3/study-progress`: separate strict and study numbers, practised quizzes included.
- `frontend/study-mode`: the old frontend keeps working against the changed backend; course named in its notices.

## Impact

- **Backend:** `shared/interfaces/models.ts` (`ICourseVersion.courseMode`, `resolveStudyMode`, `resolveStrictMode`), course version transformer, `CourseVersionController`/`CourseVersionService` (`PUT .../mode`), `ModuleController`/`SectionController`/`ItemController` and services (new `availability` PUTs, at-least-one check in all setters, server-side placement in `_resolveItemModes`), `ProgressService` and the `ItemRepository`/`ProgressRepository` strict pipelines (course mode first), `StudyProgressService`, a new practice service, controller and two collections (`practiceAttempts`, `studyQuizResults`), `CourseTransferService` and `copyCourseVersion`. No migration or backfill.
- **v3:** `@vibe/api` regen, `features/study-mode/study-mode.ts`, `features/learn/{tracks.ts,lesson-page.tsx,next-lesson.ts,quiz.tsx,quiz-api.ts,queries.ts}`, `features/courses/course-page.tsx`, `features/admin/{course-proctoring.tsx,course-content.tsx,queries.ts,course-people.tsx}`.
- **Old frontend (`frontend/`):** no required change; optional update to `utils/studyMode.ts`.

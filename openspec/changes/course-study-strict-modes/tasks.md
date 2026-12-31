# Tasks

Backend groups (1-5) ship as one backend PR, deployed first. From `backend/`: `npx vitest run <files>` for each group's tests and `npx tsc --noEmit`. Backend tests use fixtures or the in-memory test DB only, never the vibe mirror.

v3 groups (6-10) ship as a second PR after the backend is deployed and must not touch `backend/`. From `v3/`: `npx vitest run --root apps/student` and `npx tsc -b apps/student/tsconfig.app.json apps/student/tsconfig.spec.json`.

Group 11 (old frontend) is an optional third PR.

## 1. Backend: course mode and shared resolution

- [x] 1.1 Add `courseMode?: 'both' | 'strict' | 'study'` to `ICourseVersion` and expose it in the `CourseVersion` transformer (missing reads as `'both'`); extend `resolveStudyMode`/`resolveStrictMode` in `shared/interfaces/models.ts` with an optional `courseMode` argument that overrides the item > section > module chain (source `'course'`), plus `resolveModes`; verify with new cases in `resolveStrictMode.test.ts` and a new `resolveModes.test.ts` (missing = both, strict-only ignores a study-only item, study-only ignores a strict-only module, back to both restores)
- [x] 1.2 Pass the course mode into every resolver call (`ItemService._resolveItemModes`, `ProgressService.isItemStrictModeEnabled`, `getNextItemInSequence`, `getPreviousItemInSequence`, `getFirstItemInSequence`, module-wise progress ~line 5398, `ItemRepository.calculateTotalItemsCount`, `StudyProgressService.lessonsOf`) and wrap each inline strict `$ifNull` chain in `ItemRepository` (~1246) and `ProgressRepository.getHiddenOrDeletedItems` (~1794) in a `$switch` on `'$courseMode'` (course override first); verify with study-only and strict-only course fixtures that totals, `getCompletedItems`, module-wise progress and sequencing agree (extend `ProgressService.itemSequence.test.ts` and `ProgressRepository.countCompletedItems.test.ts`), and that `grep -rn "resolveStrictMode\|resolveStudyMode\|strictModeEnabled', true" backend/src` shows no call without the course mode
- [x] 1.3 Locate the item server-side for mode checks in `_resolveItemModes` and `isItemStrictModeEnabled` (`findItemsGroupByItemId` + `findVersionByItemGroupId`); verify with a test where a study read with another section's id in the URL is refused `STUDY_MODE_DISABLED` naming `section`
- [x] 1.4 Copy `courseMode` in `CourseVersionService.copyCourseVersion` and `CourseTransferService` export/import (and `CourseTransferValidators`); verify with copy and transfer round-trip tests

## 2. Backend: setters and the at-least-one-mode rule

- [ ] 2.1 Add pure `nodesWithoutMode(version, groups)` (empty for single-mode courses) and `NoModeAvailableError` (409, `name: 'NO_MODE_AVAILABLE'`, `details.nodes` with level, id, name, first 20); verify with unit tests for the item, inherited, override-fixes-it, single-mode and switching-back-to-both cases from the backend/study-mode spec
- [ ] 2.2 Run the check in all eight per-mode setters (`ModuleService`, `SectionService`, `ItemService` study/strict) on the would-be structure inside the transaction, before writing; verify in `StudyMode.test.ts`/`StrictMode.test.ts` that a refused request returns 409 and changes nothing, and that allowed requests behave as before
- [ ] 2.3 Add `PUT .../modules/:moduleId/availability`, `.../sections/:sectionId/availability` and `/api/courses/versions/:versionId/items/:itemId/availability` (body `{mode: 'inherit'|'both'|'study'|'strict'}`, `@IsIn`), writing both keys in one transaction with the check, one audit entry, and strict recompute when the strict value changes; verify with controller tests for each mapping, `inherit` deleting both keys, `none` rejected with 400, 403 student, 403 archived, 409
- [ ] 2.4 Add `PUT /api/courses/versions/:versionId/mode` (body `{courseMode}`, `@IsIn`) in `CourseVersionController`/`CourseVersionService`: Modify ability, archived 403, audit `COURSE_VERSION_UPDATE_MODE`, lower settings untouched, recompute `totalItems`/`itemCounts` and `recomputeStrictEnrollmentProgress`, at-least-one check when switching to `'both'`; verify with controller tests including strict-only then back to both restoring a study-only item, and a 409 for a legacy both-off item
- [ ] 2.5 Mark legacy no-mode nodes with `noModeAvailable: true` in the teacher course-structure response, and add read-only `modules/courses/scripts/reportNoModeNodes.ts` (prints per version, no writes); verify with a fixture test for the flag and a dry run against the test DB only
- [ ] 2.6 Regenerate the backend OpenAPI output and verify the new endpoints, `courseMode`, the availability body and the 409 schema appear

## 3. Backend: study reads and strict exclusion

- [ ] 3.1 Remove the `STUDY_MODE_QUIZ` refusal from `ItemService.readItem` for study-allowed quizzes (keep the error class); verify a study read of a quiz returns it without answers and leaves progress, current item and `user_quiz_metrics` untouched, and a study read of a study-disallowed quiz is refused `STUDY_MODE_DISABLED`
- [ ] 3.2 Verify existing strict-off behaviour still holds in a both-modes course and in a study-only course: non-study read returns `isAlreadyWatched: true` without linear gating, `startItem`/`stopItem` don't move the pointer or count, linear sequencing skips it, and removing then restoring a completed lesson gives 4 of 9 then 5 of 10 (tests against the backend/strict-mode scenarios)
- [ ] 3.3 Old-frontend compatibility tests: a normal quiz `attempt`/`submit` on a study-allowed quiz still decrements attempts, writes a submission and updates progress exactly as before; verify with the existing AttemptService tests plus one new case

## 4. Backend: practice quizzes

- [ ] 4.1 Extract pure `gradeAnswers(...)` from `AttemptService._grade`, make `_buildGradingResult` shareable, and extract question drawing with an `includePeerQuestion` flag from `_getQuestionsForAttempt`; verify existing AttemptService tests pass unchanged
- [ ] 4.2 Add `PracticeAttemptRepository` (`practiceAttempts`, TTL 24 h on `createdAt`, index `{userId, quizId}`) and `StudyQuizResultRepository` (`studyQuizResults`, unique `{userId, courseVersionId, quizId}`, `$inc`/`$max`/`$set`/`$setOnInsert` upsert); verify with repository tests, including concurrent first submissions
- [ ] 4.3 Add `PracticeService` + `PracticeController` (`POST /api/quizzes/:quizId/practice`, `POST /api/quizzes/:quizId/practice/:practiceId/submit`) with checks enrollment, server-side placement (404), lock, study allowed; no deadline/maxAttempts/rewatch/linear checks; no peer question; result shaped by the quiz's own `show*AfterSubmission` settings via the shared `_buildGradingResult`; idempotent submit; 410 after expiry; students-only result storage; rate limit on start; verify with service tests covering every backend/practice-quizzes scenario, including the three feedback-setting cases
- [ ] 4.4 Separation tests: assert `PracticeService` does not depend on `UserQuizMetricsRepository`, `AttemptRepository`, `SubmissionRepository` or `ProgressService`, and that a full practice start+submit leaves `quiz_attempts`, `quiz_submission_results`, `user_quiz_metrics`, progress, watch time, enrollment percentage and HP unchanged; and that a strict submission creates no `studyQuizResults` row
- [ ] 4.5 Add `GET /api/progress/courses/:courseId/versions/:versionId/study-quiz-results`, omitting scores for quizzes that don't show the score; verify with controller tests (two practices give best 4/5, latest 4/5, 2 submissions; a score-hidden quiz shows only submissions and dates)

## 5. Backend: study progress

- [ ] 5.1 In `StudyProgressService`, add `QUIZ` to `STUDY_PROGRESS_TYPES`, drop no-mode nodes, count practised quizzes as covered, and read strict completions without the strict filter (new `ProgressRepository` method that still drops hidden/deleted); keep the study-view endpoint refusing quizzes with 400; verify with `computeStudyProgress`/`lessonsOf` unit tests for every backend/study-progress scenario (denominators, the four confirmed cases, removed-from-strict-after-completion, removed-from-study, study-only put into strict)
- [ ] 5.2 Include `quizResults` in the study-progress response and keep the enrollment list's study progress as a separate field; verify with controller tests that strict `percentCompleted` is unchanged

## 6. v3: shared mode helpers and API

- [ ] 6.1 Regenerate `@vibe/api` (`packages/api/openapi.json`, `src/schema.ts`) from the deployed backend; verify `tsc` passes
- [ ] 6.2 In `features/study-mode/study-mode.ts` add `resolveModes` (course mode override, `'course'` source), `availableIn`, `availabilityOf`, and replace `hiddenInStudyMode`/`itemsForTrack` with the tagging version; `studyModeLevel('course')` returns "this course"; switch `next-lesson.ts` to the helper; verify with `study-mode.spec.tsx` and `next-lesson.spec.tsx` cases (strict-only course, study-only course, module override in a both course, no-mode item hidden, study-only skipped by next lesson)

## 7. v3: student modes and navigation

- [ ] 7.1 Mode picker only for `courseMode: 'both'`: `useCourseTrack` forces the course's mode otherwise, `TrackSwitcher` not rendered, `?track=` of the other mode redirects; verify with specs for strict-only, study-only on a phone, and both modes
- [ ] 7.2 Course page outline and counts per track: "Study mode only"/"Strict mode only" badges with links in the other track, hide no-mode lessons, counts per the v3/study-mode "Counts per mode" scenario, Continue skips unavailable lessons; replace `study-mode-quizzes.spec.tsx` with specs for the new rules
- [ ] 7.3 Lesson page: short `StudyOnlyLesson` notice with one "Open in study mode" button for strict links to study-only lessons (no start/stop calls), study Previous/Next skip strict-only lessons, `ContinueOnComputer` offers study mode for study-allowed quizzes; verify with `lesson.spec.tsx`/`tracks.spec.tsx` cases asserting no tracking request is sent

## 8. v3: practice quizzes

- [ ] 8.1 Add `createPractice`/`submitPractice`/`useStudyQuizResults` in `quiz-api.ts`/`queries.ts`; give `QuizRunner` a `mode: 'strict' | 'practice'` prop (practice banner, no proctoring, "Practise again", full review) and render it from `BlueLesson` for quizzes; verify with `quiz.spec.tsx` cases: practice on a phone, no strict attempts left, review shows answers only when the quiz does
- [ ] 8.2 Keep scores apart: practice submit invalidates only study queries and never calls `useAfterQuizSubmit`; study outline shows "Practice best x/y"; strict quiz intro shows only strict attempts; verify with specs for "Strict mode after practice", "Strict score not shown as practice" and "After practice"

## 9. v3: separate progress numbers

- [ ] 9.1 Course page and course cards show "Strict progress" and "Study progress" labelled separately (only one in single-mode courses), outline marks practised quizzes as covered; verify with `v3/study-progress` scenario specs

## 10. v3: Studio controls

- [ ] 10.1 Add a "Course mode" choice (shadcn `RadioGroup` or `Select`: "Both modes (default)", "Strict mode only", "Study mode only") to the "Course progression" section of `CourseProctoring` in `course-proctoring.tsx`, saved with a new `useSetCourseMode` (`PUT .../mode`), not through the settings PUT; verify with a `studio-course-mode.spec.tsx` (save, failure toast, linear progression untouched)
- [ ] 10.2 In `course-content.tsx` replace `StudyModeSubmenu`/`StrictModeSubmenu` with one `AvailabilitySubmenu` ("Same as <parent> (currently X)", "Both modes", "Study mode only", "Strict mode only") using a new `useSetAvailability`; "Study mode only"/"Strict mode only" badges with "(inherited)"; all controls disabled with "This course is strict mode only"/"study mode only" in single-mode courses while showing stored choices; 409 reverts with a sonner toast naming the nodes; "No mode" badge for `noModeAvailable`; verify by rewriting `studio-study-mode.spec.tsx` and `studio-strict-mode.spec.tsx` into `studio-availability.spec.tsx` covering every v3/study-mode Studio scenario
- [ ] 10.3 People tab headers "Strict progress" / "Study progress"; verify by extending `studio-people-study.spec.tsx`
- [ ] 10.4 Run the full v3 checks (vitest, tsc, nx lint and typecheck) and `openspec validate --all --strict`; capture before/after screenshots for the PR

## 11. Old frontend (optional, separate PR)

- [ ] 11.1 In `frontend/src/utils/studyMode.ts` accept `'course'` as a source ("this course") and let `studyModeState` take the course as the outermost parent, wired from `teacher-course-page.tsx`; verify with its unit tests and that student flows on a computer are unchanged

## Workflow follow-up

- Archive `study-mode-hide-quizzes` before archiving this change, so this change's REMOVED "Quizzes are strict-mode only" applies after its delta.
- Archive this change after both PRs are merged and deployed.

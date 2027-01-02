# Spec Delta

## MODIFIED Requirements

### Requirement: Study progress calculation
A student's study progress SHALL be: the visible videos, articles and quizzes available in study mode that the student studied or practised in study mode, or completed in strict mode, over all visible videos, articles and quizzes available in study mode. It SHALL be calculated from the current course structure and settings each time it is requested. A strict completion SHALL count even if the lesson has since left strict mode.

#### Scenario: Mix of study and strict
- **WHEN** a version has 4 study-allowed videos and articles, and the student studied 1 and completed a different one in strict mode
- **THEN** their study progress is 2 of 4 (50%)

#### Scenario: Strict-only and quiz lessons are left out
- **WHEN** a version has 3 study-allowed videos, 1 video in a module where study mode is off, and 2 quizzes in a section where study mode is off
- **THEN** the total is 3

#### Scenario: Study-allowed quizzes are counted
- **WHEN** a version has 3 study-allowed videos, 2 study-allowed quizzes, and 1 video in a module where study mode is off
- **THEN** the total is 5

#### Scenario: Practised quiz counts
- **WHEN** a student submits a practice attempt on a study-allowed quiz, at any score
- **THEN** that quiz counts as covered in their study progress

#### Scenario: Teacher later disables study mode
- **WHEN** a student studied a video and the teacher then disables study mode for its module
- **THEN** that video no longer counts in the total or the studied count, and counts again if study mode is turned back on

#### Scenario: Nothing studyable
- **WHEN** a version has no study-allowed videos, articles or quizzes
- **THEN** study progress is 0 of 0 with 0%

### Requirement: Student reads their study progress
The backend SHALL return an enrolled student's study progress for a course version: lessons covered, total, a whole-number percentage, and the ids of the lessons that count as covered. It SHALL also return the student's study quiz results for the version.

#### Scenario: Reading study progress
- **WHEN** an enrolled student requests their study progress
- **THEN** the response has the covered count, the total, the percentage, the covered lesson ids and their practice results

#### Scenario: Strict progress unaffected
- **WHEN** a student has study views and practice results but no strict completions
- **THEN** their study progress reflects the study views and practice, and their strict progress is still 0%

### Requirement: Teachers see each student's study progress
The course enrollment list available to a course's instructors SHALL include each student's study progress (covered, total, percentage), calculated as above, as a field separate from the existing strict progress, which SHALL be unchanged.

#### Scenario: Enrollment list
- **WHEN** an instructor loads the course version's enrollment list
- **THEN** each student entry includes its study progress, and the existing progress value is the strict progress, unchanged

## ADDED Requirements

### Requirement: Study and strict progress have separate denominators
The study total SHALL be the visible videos, articles and quizzes available in study mode. The strict total SHALL be the visible lessons in strict mode. A lesson only in study mode SHALL be in the study total only; a lesson only in strict mode SHALL be in the strict total only; a lesson in both SHALL be in both. Only strict completions SHALL count towards strict progress.

#### Scenario: Study-only item studied
- **WHEN** a student studies a video that is in study mode only
- **THEN** their study progress goes up and their strict progress is unchanged

#### Scenario: Strict-only item completed
- **WHEN** a student completes, in strict mode, a video that is in strict mode only
- **THEN** their strict progress goes up and their study progress is unchanged

#### Scenario: Both-modes item completed in strict mode
- **WHEN** a student completes, in strict mode, a video available in both modes that they never studied
- **THEN** both their strict progress and their study progress go up

#### Scenario: Both-modes item studied in study mode
- **WHEN** a student studies, in study mode, a video available in both modes
- **THEN** their study progress goes up and their strict progress is unchanged

#### Scenario: Both-modes quiz passed in strict mode
- **WHEN** a student passes a quiz available in both modes in strict mode and never practised it
- **THEN** it counts as covered in study progress, and they have no practice score for it

### Requirement: Mode changes after the fact
When an instructor changes a lesson's modes, both numbers SHALL be recalculated from the current settings, and no student's study views, practice results or strict completions SHALL be deleted.

#### Scenario: Removed from strict mode after a strict completion
- **WHEN** a student completed a both-modes video in strict mode, and the instructor removes it from strict mode
- **THEN** it leaves the student's strict total and completed count, and still counts as covered in their study progress

#### Scenario: Removed from study mode after studying
- **WHEN** a student studied a both-modes video, and the instructor disables study mode for it
- **THEN** it leaves the study total and covered count, and their strict progress is unchanged

#### Scenario: Study-only video put into strict mode
- **WHEN** a student studied a study-only video, and the instructor puts it into strict mode
- **THEN** it joins the strict total as not completed, because studying never counts as a strict completion

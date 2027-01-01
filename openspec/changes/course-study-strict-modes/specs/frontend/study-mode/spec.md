# Spec Delta

## MODIFIED Requirements

### Requirement: Computer behaviour unchanged
On a computer, the production app SHALL keep its current behaviour for every item: linear progression, proctoring and progress recording as today, whatever the study-mode setting. It SHALL keep working unchanged against a backend with a course mode, availability endpoints and study-mode practice quizzes: every quiz it serves SHALL still be attempted and graded as a strict attempt.

#### Scenario: Study-allowed video on a computer
- **WHEN** a student on a computer opens a video where study mode is allowed
- **THEN** it opens with proctoring and progress exactly as it does today

#### Scenario: Quiz on a computer after the backend change
- **WHEN** a student on a computer takes a quiz where study mode is allowed
- **THEN** the attempt uses a strict attempt, is graded and updates progress exactly as before

#### Scenario: Study-only video on a computer
- **WHEN** a student on a computer opens a video that is out of strict mode
- **THEN** it plays without changing their progress or current lesson, as it does today

### Requirement: Phone fallback for strict-only content
On a phone, items that can't be opened in study mode by this app (quizzes, items where study mode is disallowed, and non-video items) SHALL keep showing the existing "use a computer" screen. When the instructor has disabled study mode, that screen SHALL say so, naming the course, module, section or lesson that disabled it.

#### Scenario: Instructor-disabled video on a phone
- **WHEN** a student on a phone opens a video whose module disallows study mode
- **THEN** they see the "use a computer" screen, which says the instructor has disabled study mode for this module

#### Scenario: Strict-only course on a phone
- **WHEN** a student on a phone opens a video in a course whose mode is strict only
- **THEN** they see the "use a computer" screen saying the instructor has disabled study mode; the old app doesn't know about course-level settings, so it names "this lesson" rather than the course

#### Scenario: Quiz on a phone
- **WHEN** a student on a phone opens a quiz
- **THEN** they see the "use a computer" screen and no attempt starts

#### Scenario: Unproctored item on a phone
- **WHEN** a student on a phone opens an item whose resolved proctoring detectors are all off
- **THEN** it opens and records progress exactly as it does today

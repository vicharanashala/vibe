# Spec Delta

## Purpose

Lets students practise quizzes in study mode: graded attempts whose feedback follows the quiz's own settings, stored only as study results and kept apart from every strict-mode quiz record, progress number and reward.

## ADDED Requirements

### Requirement: Start a practice attempt
The backend SHALL let an enrolled student start a practice attempt on a quiz where study mode is allowed. It SHALL return the quiz's questions, drawn and randomised the same way as a strict attempt, without answers. It SHALL NOT check, use up or change strict attempts.

#### Scenario: Practice with no strict attempts left
- **WHEN** a student has used all strict attempts of a quiz where study mode is allowed, and starts a practice attempt
- **THEN** the practice attempt starts, and their strict remaining attempts are still 0

#### Scenario: Questions drawn like a strict attempt
- **WHEN** a quiz draws 5 of 20 bank questions with parameterised values
- **THEN** a practice attempt gets 5 questions drawn and parameterised the same way a strict attempt would be

#### Scenario: Peer questions left out
- **WHEN** a quiz would add an ungraded student-contributed question to a strict attempt
- **THEN** a practice attempt does not include it and no peer response is recorded

### Requirement: Practice attempts are allowed only where study mode is
A practice attempt SHALL be refused with 403 `STUDY_MODE_DISABLED` when study mode resolves to disallowed for the quiz, with `CONTENT_LOCKED` when the quiz is locked, with 404 when the quiz is not in the course version, and as not enrolled for callers not enrolled. Nothing SHALL be stored by a refused request.

#### Scenario: Strict-only quiz
- **WHEN** a student starts a practice attempt on a quiz whose module disallows study mode
- **THEN** the request is rejected with `STUDY_MODE_DISABLED` naming `module`, and nothing is stored

#### Scenario: Locked quiz
- **WHEN** a student starts a practice attempt on a locked quiz
- **THEN** the request is rejected with `CONTENT_LOCKED`

#### Scenario: Deadline passed
- **WHEN** a quiz's strict deadline has passed
- **THEN** a practice attempt can still be started, because practice never counts

### Requirement: Submit a practice attempt
Submitting a practice attempt SHALL grade it with the same grading as a strict attempt and return the result exactly as the quiz's own settings allow after a strict submission: score, maximum and pass or fail only when it shows the score, and per-question feedback, correct answers and explanations only when it shows them. A practice attempt SHALL be submitted at most once.

#### Scenario: Quiz shows everything
- **WHEN** a quiz shows score, correct answers and explanations after submission, and a student submits a practice attempt with 3 of 5 right
- **THEN** the response has score 3 of 5, pass or fail, and each question's correct answer and explanation

#### Scenario: Quiz hides answers
- **WHEN** a quiz shows the score but not correct answers or explanations after submission
- **THEN** the practice response has the score and no correct answers or explanations, the same as a strict submission

#### Scenario: Quiz hides the score
- **WHEN** a quiz does not show the score after submission
- **THEN** the practice response has no score or pass or fail

#### Scenario: Submitting twice
- **WHEN** the student submits the same practice attempt again
- **THEN** the first result is returned and nothing new is stored

#### Scenario: Expired practice attempt
- **WHEN** a student submits a practice attempt more than 24 hours after starting it
- **THEN** the request is rejected with 410 and nothing is stored

### Requirement: Practice never touches strict records
Starting or submitting a practice attempt SHALL NOT create, change or be read as strict quiz attempts, quiz submissions, quiz metrics, progress, watch time, the current lesson, enrollment percentages, completion, leaderboards, certificates or HP points.

#### Scenario: Practice changes nothing in strict mode
- **WHEN** a student who has never attempted a quiz in strict mode passes a practice attempt on it
- **THEN** they have no strict attempt, submission or quiz metrics for it, their strict remaining attempts are the quiz's maximum, the quiz is not completed, and their strict percentage, current lesson, leaderboard position and HP are unchanged

#### Scenario: Linear course after practice
- **WHEN** in a linear course a student passes a practice attempt on the quiz that is their current lesson
- **THEN** their current lesson is still that quiz in strict mode

### Requirement: Study quiz results
For each student and quiz, the backend SHALL keep the study result of their practice: number of practice submissions, best score, latest score, maximum score, and first and last practised times. It SHALL return them to the student for a course version, leaving out scores when the quiz doesn't show the score, and SHALL never take them from strict submissions.

#### Scenario: Reading study results
- **WHEN** a student practised a quiz twice, scoring 2 of 5 then 4 of 5
- **THEN** their study result for it is 2 submissions, best 4 of 5, latest 4 of 5

#### Scenario: Score hidden by the quiz
- **WHEN** a student practised a quiz that doesn't show the score after submission
- **THEN** their study result shows the number of practice submissions and when, with no score

#### Scenario: Strict attempt is not a practice score
- **WHEN** a student scores 5 of 5 on a strict attempt of a quiz they never practised
- **THEN** they have no study result for that quiz

### Requirement: Practice is for students only
For instructors, managers and teaching assistants of the course, a practice attempt SHALL be graded and returned as for a student, but SHALL NOT store a study result.

#### Scenario: Instructor practises
- **WHEN** an instructor of the course submits a practice attempt
- **THEN** the graded result is returned and no study result is stored

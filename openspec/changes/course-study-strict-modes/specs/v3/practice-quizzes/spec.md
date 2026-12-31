# Spec Delta

## Purpose

How the v3 student app runs quizzes as practice in study mode, with feedback as the quiz's settings allow, and shows practice results apart from strict quiz results and strict progress.

## ADDED Requirements

### Requirement: Practice quiz in study mode
Opening a study-allowed quiz in study mode SHALL start a practice quiz on any device, with no proctoring and no camera. It SHALL say clearly that practice doesn't use attempts or count towards strict progress or the certificate.

#### Scenario: Practise on a phone
- **WHEN** a student on a phone opens a study-allowed quiz in study mode and starts it
- **THEN** a practice attempt starts, no proctoring runs, and the screen says it is practice that doesn't count

#### Scenario: No strict attempts left
- **WHEN** a student with no strict attempts left opens the quiz in study mode
- **THEN** they can still practise it

### Requirement: Practice results follow the quiz's settings
After submitting a practice quiz, the app SHALL show the score, pass or fail, correct answers and explanations exactly as the quiz shows them after a strict submission, and SHALL let the student practise again.

#### Scenario: Quiz that shows answers
- **WHEN** a student submits a practice quiz that shows score, correct answers and explanations
- **THEN** they see their score and every question's correct answer and explanation, and a "Practise again" action

#### Scenario: Quiz that hides answers
- **WHEN** a student submits a practice quiz that shows the score only
- **THEN** they see their score, no correct answers or explanations, and a "Practise again" action

### Requirement: Practice and strict scores are shown apart
Wherever a quiz score is shown, the app SHALL label it as the practice score (best and latest) or the strict score, and SHALL never show one as the other. Strict mode SHALL show only strict attempts and scores.

#### Scenario: Study outline
- **WHEN** a student practised a quiz that shows scores, with a best score of 4 of 5
- **THEN** the study outline shows "Practice best 4/5" for it

#### Scenario: Strict mode after practice
- **WHEN** the same student opens the quiz in strict mode without having attempted it there
- **THEN** it shows their full strict attempts and no score

#### Scenario: Strict score not shown as practice
- **WHEN** a student passed a quiz in strict mode and never practised it
- **THEN** study mode shows the quiz as covered but with no practice score

### Requirement: Practice never moves strict state
Submitting a practice quiz SHALL NOT refresh or change the strict progress, current lesson or strict quiz state the app shows, and SHALL NOT trigger strict-mode next-lesson moves.

#### Scenario: After practice
- **WHEN** a student submits a practice quiz and returns to the course page
- **THEN** strict progress and "Continue where you left off" are unchanged, and study progress includes the quiz

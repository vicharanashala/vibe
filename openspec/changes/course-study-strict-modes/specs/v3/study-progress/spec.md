# Spec Delta

## MODIFIED Requirements

### Requirement: Study progress on the course page
The course page SHALL show the student's study progress (covered of total lessons available in study mode, and percentage) and their strict progress as two separately labelled numbers, worded so strict progress is clearly the course's progress. In a course that offers only one mode it SHALL show only that mode's number.

#### Scenario: Both shown
- **WHEN** a student who has studied 3 of 8 study-allowed lessons and completed 1 other in strict mode opens the course page
- **THEN** it shows strict progress as today and study progress of 4 of 8 (50%)

#### Scenario: After studying
- **WHEN** a student studies a new lesson and returns to the course page
- **THEN** the study progress includes it

#### Scenario: After practising
- **WHEN** a student practises a study-allowed quiz and returns to the course page
- **THEN** the study progress includes the quiz and the strict progress is unchanged

#### Scenario: Strict-only course
- **WHEN** a course offers only strict mode
- **THEN** the course page shows strict progress only

### Requirement: Covered lessons marked in the study outline
In study mode, the course outline SHALL mark videos, articles and quizzes that count as covered (studied or practised in study mode, or completed in strict mode).

#### Scenario: Studied lesson
- **WHEN** a student in study mode views the outline of a course where they studied a video
- **THEN** that video is marked as studied

#### Scenario: Practised quiz
- **WHEN** a student in study mode views the outline of a course where they practised a quiz
- **THEN** that quiz is marked as covered, with its best practice score when the quiz shows scores

### Requirement: Studio shows study progress per student
The Studio People tab SHALL show each student's strict progress and study progress in separate, labelled columns ("Strict progress", "Study progress").

#### Scenario: People tab
- **WHEN** a teacher opens a course's People tab
- **THEN** each student row shows their strict progress and, beside it, their study progress percentage, each under a heading naming its mode

# Spec Delta

## MODIFIED Requirements

### Requirement: Study-mode inheritance
For an item in a course whose course mode is `both`, the effective value SHALL come from the most specific level that is set: item first, then its section, then its module. When none of them is set, study mode SHALL be allowed. A course mode of `study` or `strict` SHALL override every lower setting, as the backend/strict-mode capability describes.

#### Scenario: Nothing set
- **WHEN** neither the item, its section nor its module has a study-mode setting
- **THEN** study mode is allowed for the item

#### Scenario: Module disallows
- **WHEN** the module disallows study mode and neither the section nor the item is set
- **THEN** study mode is disallowed for the item

#### Scenario: Item overrides its module
- **WHEN** the module disallows study mode and the item allows it
- **THEN** study mode is allowed for that item, and disallowed for the module's other unset items

#### Scenario: Section overrides its module
- **WHEN** the module allows study mode, the section disallows it, and the item is unset
- **THEN** study mode is disallowed for the item

#### Scenario: Strict-only course
- **WHEN** the course mode is `strict` and an item allows study mode
- **THEN** study mode is disallowed for the item, from `course`

#### Scenario: Study-only course
- **WHEN** the course mode is `study` and a module disallows study mode
- **THEN** study mode is allowed for that module's items, from `course`

### Requirement: Lesson responses report the effective study-mode value
The lesson read response SHALL include whether study mode is allowed and whether the item is in strict mode, each resolved with its source level (`item`, `section`, `module`, `course` or `default`). Course-structure responses SHALL include the course mode and each module's, section's and item's own study-mode and strict-mode settings, so editors can tell "set here" from "inherited".

#### Scenario: Student opens a lesson
- **WHEN** an enrolled student reads an item whose module disallows study mode
- **THEN** the response says study mode is not allowed for that item, from `module`, and whether it is in strict mode

#### Scenario: Teacher views course structure
- **WHEN** a teacher loads the course version structure
- **THEN** it shows the course mode, and each module, section and item shows its own setting for both modes: on, off or unset

### Requirement: Study-mode lesson read
A lesson read that asks for study mode SHALL return the item, quizzes included, when study mode is allowed for it, even if linear progression would lock it. It SHALL NOT change the student's progress or current position. A quiz returned this way SHALL be usable only for practice attempts.

#### Scenario: Reading ahead in study mode
- **WHEN** linear progression is on and an enrolled student asks for a later, not-yet-reached video in study mode, and study mode is allowed for it
- **THEN** the video is returned and the student's progress and current item are unchanged

#### Scenario: Study mode disallowed
- **WHEN** a student asks for an item in study mode where study mode resolves to disallowed
- **THEN** the request is rejected with 403 and an error code identifying study mode as disabled with the level that disallows it, and the student's progress is unchanged

#### Scenario: Quiz in study mode
- **WHEN** a student asks for a quiz item in study mode and study mode is allowed for it
- **THEN** the quiz is returned without answers, and the student's progress, current item and quiz attempts are unchanged

#### Scenario: Not enrolled
- **WHEN** a user not enrolled in the course asks for an item in study mode
- **THEN** the request is rejected exactly as a normal lesson read would be

## ADDED Requirements

### Requirement: Set a node's availability in one request
The backend SHALL provide, for each module, section and item, an endpoint that sets both mode settings at once from one value: `inherit` (both unset), `both` (study on, strict on), `study` (study on, strict off) or `strict` (study off, strict on). It SHALL follow the same permission, archived-version, audit and strict-recompute rules as the per-mode endpoints, which SHALL keep working.

#### Scenario: Make a video study-only
- **WHEN** an instructor sets a video's availability to `study`
- **THEN** its study-mode setting is on and its strict-mode setting is off, in one change, and strict totals are recomputed

#### Scenario: Back to inherit
- **WHEN** the instructor sets it to `inherit`
- **THEN** both of its settings are unset and it follows its section and module again

#### Scenario: Neither is not a value
- **WHEN** a request asks for any other value, such as `none`
- **THEN** it is rejected with 400 and nothing changes

### Requirement: Every node keeps at least one mode
The backend SHALL refuse with 409 `NO_MODE_AVAILABLE` any change to the course mode or to a mode setting after which any module, section or item would resolve to neither study mode nor strict mode. The refusal SHALL list the nodes that would be left without a mode, and nothing SHALL change.

#### Scenario: Both off on one item through the old endpoints
- **WHEN** an item resolves to study mode disallowed and an instructor sets its strict mode to off through the per-mode endpoint
- **THEN** the request is rejected with 409 `NO_MODE_AVAILABLE` naming that item, and the item stays in strict mode

#### Scenario: Inherited conflict
- **WHEN** a video has study mode set to disallowed, and an instructor sets its module's strict mode to off
- **THEN** the request is rejected with 409 naming the video, and the module's setting is unchanged

#### Scenario: Override fixes it
- **WHEN** the same instructor first sets that video's availability to `strict`, then sets the module's availability to `study`
- **THEN** both requests succeed

#### Scenario: Single-mode courses always have a mode
- **WHEN** the course mode is `strict` or `study`
- **THEN** no module, section or item can resolve to neither mode

#### Scenario: Switching back to both
- **WHEN** a strict-only course holds an item whose own settings are both off, and an instructor sets the course mode to `both`
- **THEN** the request is rejected with 409 naming that item, and the course stays strict-only

### Requirement: Content already without a mode is closed to students
A node that already resolves to neither mode, saved before this rule existed, SHALL be refused to students in study mode as today, SHALL count in neither study nor strict totals, and SHALL be reported to teachers in the course structure so they can fix it. No data SHALL be changed automatically.

#### Scenario: Legacy both-off item
- **WHEN** an item in a both-modes course was saved before this change with study mode and strict mode both off
- **THEN** it counts in neither progress total, a study read is refused with `STUDY_MODE_DISABLED`, and the teacher's course structure marks it as available in no mode

# Spec Delta

## Purpose

Stores a course version's course mode and each module's, section's and item's strict-mode setting, resolves whether each lesson is in strict mode, and keeps lessons outside strict mode out of strict progress, sequencing and completion.

## ADDED Requirements

### Requirement: Course mode
A course version SHALL have one course mode: `both`, `strict` or `study`. A version without one SHALL read as `both`. The course mode SHALL survive a version copy, export and import.

#### Scenario: Existing course
- **WHEN** a course version saved before this change is read
- **THEN** its course mode is `both` and its lessons behave exactly as before

#### Scenario: Copy keeps the course mode
- **WHEN** a course version whose course mode is `strict` is copied, exported or imported
- **THEN** the new version's course mode is `strict`

### Requirement: Single-mode courses override lower settings
When the course mode is `strict`, every lesson SHALL be in strict mode and none in study mode. When it is `study`, every lesson SHALL be in study mode and none in strict mode. Module, section and item mode settings SHALL be kept unchanged but ignored, and SHALL apply again when the course mode returns to `both`. The resolved value SHALL report source `course`.

#### Scenario: Strict-only course ignores a study-only item
- **WHEN** an item is set to strict mode off and the course mode is `strict`
- **THEN** the item is in strict mode and not in study mode, from `course`, and its own setting is still stored

#### Scenario: Back to both
- **WHEN** the course mode is then set back to `both`
- **THEN** the item is out of strict mode again, from `item`

### Requirement: Strict-mode setting on modules, sections and items
Modules, sections and items SHALL each carry an optional strict-mode setting: on, off or unset. Unset means "inherit". Content created before this setting SHALL read as unset, and the settings SHALL survive a version copy or transfer.

#### Scenario: Existing content
- **WHEN** a module, section or item that has never had the setting is read
- **THEN** its strict-mode setting is unset

### Requirement: Strict-mode inheritance in a both-modes course
When the course mode is `both`, an item's effective strict-mode value SHALL come from the most specific level that is set: item, then section, then module. When none is set, the item SHALL be in strict mode, from `default`.

#### Scenario: Nothing set
- **WHEN** the course mode is `both` and neither the item, its section nor its module has a strict-mode setting
- **THEN** the item is in strict mode, from `default`

#### Scenario: Section overrides module
- **WHEN** a module is in strict mode, its section is set to off and the item is unset
- **THEN** the item is out of strict mode, from `section`

### Requirement: Teachers set the course mode
The backend SHALL provide an endpoint that sets a course version's course mode to `both`, `strict` or `study`. It SHALL accept only callers allowed to modify that course version, refuse archived versions with 403, record an audit entry, and recompute strict totals and every enrolled student's strict progress.

#### Scenario: Instructor makes a course strict-only
- **WHEN** an instructor of the course sets the course mode to `strict`
- **THEN** the request succeeds, every lesson is in strict mode, and strict totals and students' percentages are recomputed

#### Scenario: Student cannot change it
- **WHEN** a caller who can't modify the course version sends the request
- **THEN** the request is rejected with 403 and nothing changes

#### Scenario: Archived version
- **WHEN** the course version is archived
- **THEN** the request is rejected with 403 and nothing changes

#### Scenario: Invalid value
- **WHEN** the request sends a course mode other than `both`, `strict` or `study`
- **THEN** the request is rejected with 400

### Requirement: Strict totals and completion count only strict lessons
A course version's strict total, strict item counts, each student's completed count, percentage, module-wise progress and course completion SHALL count only visible lessons in strict mode. Nothing done in study mode SHALL count.

#### Scenario: Study-only lesson
- **WHEN** a version has 10 visible lessons and 2 of them are out of strict mode
- **THEN** the strict total is 8, and a student who completed the other 8 in strict mode is at 100% and the course is complete

#### Scenario: Study activity does not count
- **WHEN** a student studies every video and practises every quiz in study mode and completes nothing in strict mode
- **THEN** their strict percentage is 0% and the course is not complete

#### Scenario: Study-only course
- **WHEN** the course mode is `study`
- **THEN** the strict total is 0

### Requirement: Strict sequencing skips lessons outside strict mode
In a linear course, the next, previous and first lesson in strict order SHALL skip lessons out of strict mode, so they never block a student's strict progression or become their current lesson.

#### Scenario: Study-only lesson between two strict lessons
- **WHEN** lesson 2 is out of strict mode and a student completes lesson 1 in strict mode
- **THEN** their current lesson becomes lesson 3, and they can open lesson 3

### Requirement: Changing strict mode recomputes strict progress without losing completions
When the course mode or any strict-mode setting changes, the backend SHALL recompute the version's strict totals and every enrolled student's strict completed count and percentage. Completion records SHALL be kept, so a lesson put back into strict mode counts again for students who completed it.

#### Scenario: Removing a completed lesson from strict mode
- **WHEN** a student completed 5 of 10 strict lessons, and the instructor removes one of those 5 from strict mode
- **THEN** the student's strict progress becomes 4 of 9

#### Scenario: Putting it back
- **WHEN** the instructor then sets that lesson back to strict mode
- **THEN** the student's strict progress is 5 of 10 again

### Requirement: Strict reads of lessons outside strict mode stay open but untracked
A lesson read that does not ask for study mode SHALL, for an item out of strict mode, return the item without the linear-progression check, reported as already watched, and starting, stopping or completing it SHALL NOT change strict progress or the current lesson. This keeps clients that don't know the setting working.

#### Scenario: Old client opens a study-only video
- **WHEN** a client reads, starts and stops a video that is out of strict mode without asking for study mode
- **THEN** the video is returned and plays, and the student's strict progress and current lesson are unchanged

### Requirement: Mode is resolved from where the lesson sits
Whether a lesson is in strict mode or study mode SHALL be worked out on the server from where the lesson actually sits in the course, never from module or section ids sent in the request.

#### Scenario: Wrong section in the URL
- **WHEN** a student reads, in study mode, an item whose section disallows study mode, using another section's id in the URL
- **THEN** the request is rejected with `STUDY_MODE_DISABLED` naming `section`

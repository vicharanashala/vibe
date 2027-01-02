# Spec Delta

## MODIFIED Requirements

### Requirement: Instructor-disabled notice
When study mode is disallowed for an item in a both-modes course, study mode SHALL NOT open it. Instead it SHALL say that the instructor has disabled study mode for this module, section or item (naming the level that disallows it) and offer to open it in strict mode.

#### Scenario: Module disabled by the instructor
- **WHEN** a student in study mode opens an item whose module disallows study mode
- **THEN** they see that the instructor has disabled study mode for this module, with an action to switch to strict mode

#### Scenario: Outline marks disabled content
- **WHEN** a student in study mode views the outline of a course where some content disallows study mode
- **THEN** that content is marked as strict-mode only

### Requirement: Strict mode is PC-only
Strict mode SHALL NOT open lessons or quizzes on a device whose primary input is touch. It SHALL show a "continue on a computer" screen instead and, where study mode is allowed for the item (quizzes included, as practice), offer to open it in study mode.

#### Scenario: Strict mode on a phone
- **WHEN** a student opens a lesson in strict mode on a phone
- **THEN** the lesson does not start, no progress is recorded, and they are asked to continue on a computer

#### Scenario: Offer study mode on a phone
- **WHEN** that lesson allows study mode
- **THEN** the screen also offers to open it in study mode

#### Scenario: Quiz on a phone
- **WHEN** a student opens a study-allowed quiz in strict mode on a phone
- **THEN** no attempt starts, and the screen offers to practise it in study mode

#### Scenario: Touchscreen laptop
- **WHEN** a student uses a laptop whose primary input is a mouse or trackpad, even with a touchscreen
- **THEN** strict mode works as normal

## REMOVED Requirements

### Requirement: Quizzes are strict-mode only
**Reason**: Quizzes in study mode are now practice quizzes (graded, never counting). This also supersedes the `study-mode-hide-quizzes` change, which hid quizzes from study mode's outline, counts and navigation.
**Migration**: See "Quizzes are practised in study mode" below and the `v3/practice-quizzes` capability. Quizzes reappear in study mode wherever study mode is allowed for them.

### Requirement: Studio study-mode switches
**Reason**: Replaced by one "Available in" control per module, section and item, which sets study and strict mode together, and a course mode in the course settings.
**Migration**: See "Studio availability control" and "Studio course mode setting" below. The stored settings are unchanged.

## ADDED Requirements

### Requirement: Quizzes are practised in study mode
Where study mode is allowed for a quiz, study mode SHALL list it in the outline and counts, step onto it with Previous/Next and Continue, and open it as a practice quiz. A quiz where study mode is disallowed SHALL be treated like any other strict-only lesson.

#### Scenario: Study syllabus with quizzes
- **WHEN** a student views a course's syllabus in study mode and two of its quizzes allow study mode
- **THEN** both quizzes are listed, labelled as practice, and counted

#### Scenario: Strict-only quiz in study mode
- **WHEN** a quiz's study mode is disallowed and a student views the study syllabus
- **THEN** it is marked "Strict mode only" and study navigation skips it

### Requirement: Mode picker only when the course offers both modes
The course page and lessons SHALL show the mode picker only when the course mode is `both`. In a strict-only or study-only course they SHALL use that mode whatever the saved choice or `?track=` link, and say which mode the course uses.

#### Scenario: Strict-only course
- **WHEN** a course's mode is strict only
- **THEN** the course page shows no mode picker, opens in strict mode, and a `?track=blue` link opens the lesson in strict mode

#### Scenario: Study-only course on a phone
- **WHEN** a course's mode is study only and a student opens it on a phone
- **THEN** lessons open in study mode with no "continue on a computer" screen

#### Scenario: Both modes
- **WHEN** a course's mode is both
- **THEN** the picker is shown as today

### Requirement: Lessons outside the current mode
In a both-modes course, the outline SHALL list a lesson not available in the current mode with a "Study mode only" or "Strict mode only" badge, linking to it in the other mode. Previous/Next, Continue and the next lesson after completing one SHALL skip it. Lessons in neither mode SHALL NOT be shown to students.

#### Scenario: Study-only lesson in strict mode
- **WHEN** a student in strict mode views the outline and one video is study-only
- **THEN** it has a "Study mode only" badge and opens in study mode when clicked

#### Scenario: Direct strict link to a study-only lesson
- **WHEN** a student opens a strict-mode link to a study-only lesson
- **THEN** no tracking or proctoring starts, and a short notice says the lesson is in study mode, with one "Open in study mode" button

#### Scenario: Next after a completed lesson
- **WHEN** a student completes lesson 1 in strict mode and lesson 2 is study-only
- **THEN** the next-lesson action goes to lesson 3

#### Scenario: Study Next skips strict-only lessons
- **WHEN** a student presses Next in study mode and the next lesson is strict-only
- **THEN** they go to the first later lesson available in study mode

### Requirement: Counts per mode
Strict mode's lesson counts on the course page SHALL leave out lessons out of strict mode, matching the strict total the backend reports, and study mode's counts SHALL include only lessons available in study mode.

#### Scenario: Counts per mode
- **WHEN** a course has 8 lessons, 2 of them study-only and 1 strict-only
- **THEN** strict mode counts 6 lessons and study mode counts 7

### Requirement: Studio course mode setting
ViBe Studio's course settings, next to linear progression and seek forward, SHALL offer the course mode as one shadcn choice: "Both modes (default)", "Strict mode only", "Study mode only". A save failure SHALL keep the saved value and show an error toast.

#### Scenario: Make a course strict-only
- **WHEN** a teacher chooses "Strict mode only" and saves
- **THEN** the course mode is saved and students see the course in strict mode only

#### Scenario: Save failure
- **WHEN** saving the course mode fails
- **THEN** the choice shows the saved value again and an error toast explains it wasn't saved

### Requirement: Studio availability control
ViBe Studio SHALL give each module, section and item one "Available in" control with four choices: "Same as <parent> (currently X)", "Both modes", "Study mode only" and "Strict mode only", saved in one request. It SHALL never offer "neither". Each node SHALL show a badge for a single-mode result, marked inherited when it comes from a parent.

#### Scenario: Make a section study-only
- **WHEN** a teacher sets a section to "Study mode only"
- **THEN** the section shows "Study mode only", and its items set to "Same as section" show "Study mode only (inherited)"

#### Scenario: Same as parent
- **WHEN** a module is strict-only and a teacher opens the control on one of its videos with no own setting
- **THEN** the first choice reads "Same as module (currently Strict mode only)" and is selected

#### Scenario: Override inside a study-only module
- **WHEN** a teacher sets one video in a study-only module to "Both modes"
- **THEN** that video shows no single-mode badge, and the module's other videos stay "Study mode only (inherited)"

#### Scenario: Refused by the backend
- **WHEN** saving a choice is refused because a lesson would be left in no mode
- **THEN** the control shows the saved value again and a toast names that lesson

### Requirement: Studio controls in a single-mode course
When the course mode is strict only or study only, Studio SHALL show every module, section and item control disabled with "This course is strict mode only" (or study mode only), keeping their stored choices visible, and SHALL enable them again when the course mode returns to both.

#### Scenario: Strict-only course
- **WHEN** a teacher opens the Content tab of a strict-only course
- **THEN** each "Available in" control is greyed out with "This course is strict mode only"

#### Scenario: Back to both modes
- **WHEN** the teacher sets the course mode back to "Both modes"
- **THEN** the controls are enabled and show the choices they had before

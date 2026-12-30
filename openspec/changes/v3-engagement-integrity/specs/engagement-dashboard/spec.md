## ADDED Requirements

### Requirement: Opt-in tracking
The app SHALL record engagement signals only when tracking is enabled, and never in study mode.

#### Scenario: Disabled by default
- **WHEN** `VITE_ENGAGEMENT_TRACKING` is unset
- **THEN** no events are sent

### Requirement: Filterable report
The report SHALL show the score, metrics and a timeline filterable by All, Warnings and Flags.

#### Scenario: Load failure
- **WHEN** the summary cannot be loaded
- **THEN** an error and a retry button are shown

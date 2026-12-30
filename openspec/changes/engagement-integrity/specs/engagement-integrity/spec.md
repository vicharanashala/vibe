## ADDED Requirements

### Requirement: Explained score
The system SHALL return a score from 0 to 100 with one explanation line per signal.

#### Scenario: Nothing tracked
- **WHEN** a session has zero duration
- **THEN** the summary reports `hasData: false`

### Requirement: Session privacy
Only the owner, course staff without a cohort restriction, and admins SHALL read a session.

#### Scenario: Another student
- **WHEN** a different student requests the summary
- **THEN** the response is 403

# Engagement and integrity analytics

Records tab, window, idle, retry and rewatch signals during strict-mode lessons and turns them into an explained 0–100 score. It supports ViBe's attention and integrity goals by showing what happened, without acting on it automatically.

## Run locally
1. Backend: start as usual. The module loads automatically. `ENGAGEMENT_STORE=memory` keeps engagement data in memory; the rest of ViBe still needs MongoDB and Firebase.
2. v3: set `VITE_ENGAGEMENT_TRACKING=true` and start the student app.
3. Open a strict-mode lesson. Copy `sessionId` from the `/api/engagement/events` request and visit `/engagement/<sessionId>`.

Tests:
- `cd backend && npx vitest run src/modules/engagement`
- `cd v3 && npx vitest run --root apps/student engagement`

## API
Both need `Authorization: Bearer <Firebase ID token>`.

### POST /api/engagement/events
```json
{
  "sessionId": "uuid", "courseId": "objectId", "versionId": "objectId", "itemId": "objectId",
  "durationMs": 60000,
  "events": [{ "id": "uuid", "type": "tab_hidden", "severity": "warning", "at": "2026-12-30T10:00:00Z" }]
}
```
`201 { "accepted": 1 }`. At most 100 events. 400 invalid, 401 signed out, 403 not enrolled or not your session.

### GET /api/engagement/sessions/:sessionId/summary
`200 { sessionId, score, hasData, status, breakdown[], metrics{}, timeline[] }`. 401, 403, 404.

## Before enabling for learners
Add disclosure and consent text. Treat the score as a prompt for review: it is client-reported, unvalidated and forgeable.

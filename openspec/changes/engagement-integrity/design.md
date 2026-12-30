# Design

```mermaid
flowchart LR
  L[v3 lesson page] --> H[useEngagementTracker]
  H -- POST /api/engagement/events --> C[EngagementController]
  C --> S[EngagementService] --> R[(Mongo or memory store)]
  D[EngagementDashboard] -- GET summary --> C
  S --> E[scoreEngine]
```

The score is computed on read, on the server only, so weights can change without migrating data.

## Score
`score = clamp(0, 100, 100 - penalties)`

| Signal | Penalty |
| --- | --- |
| Time away (tab or window) | 35 × min(1, awayRatio / 0.3) |
| Idle time | 20 × min(1, idleRatio / 0.4) |
| Tab switches | 5 each after the first, at most 25 |
| Quiz retries | 2.5 each after the second, at most 10 |
| Rewatches | 0 (context only) |

Good is 80 or more, Review 55 to 79, Flagged below 55. Active watch time is the duration minus away and idle time, so it is scored through those two penalties and not counted twice. Weights are a starting point and are not validated against real learner data.

## Limits
Events come from the learner's browser and can be forged, so the score must not trigger penalties by itself. Duration runs on the client clock.

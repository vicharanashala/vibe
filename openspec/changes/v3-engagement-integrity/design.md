# Design
- Video playback counts as activity, so watching is never idle.
- Blur that only moves focus into the player iframe is ignored.
- A blur followed by tab hidden counts as one away interval.
- Failed batches are requeued; the server deduplicates by event id.
- The API call is a small local `fetch` until `@vibe/api` is regenerated.
- shadcn components only.

Known gaps: activity inside the iframe is invisible (a paused video can read as idle), and leaving the window while the iframe has focus is missed unless the tab is hidden.

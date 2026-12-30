/** Mirrors backend/src/modules/engagement/types.ts. Move to @vibe/api once the schema is regenerated. */
export type Severity = 'info' | 'warning' | 'flag';
export type EngagementEventType =
  | 'session_start'
  | 'session_end'
  | 'tab_hidden'
  | 'tab_visible'
  | 'window_blur'
  | 'window_focus'
  | 'idle_start'
  | 'idle_end'
  | 'quiz_retry'
  | 'rewatch';

export interface EngagementEvent {
  id: string;
  type: EngagementEventType;
  severity: Severity;
  at: string;
  durationMs?: number;
}

export interface EventBatch {
  sessionId: string;
  courseId: string;
  versionId: string;
  itemId: string;
  durationMs: number;
  events: EngagementEvent[];
}

export interface EngagementSummary {
  sessionId: string;
  score: number;
  hasData: boolean;
  status: 'good' | 'review' | 'flagged';
  breakdown: { signal: string; points: number; explanation: string }[];
  metrics: {
    durationMs: number;
    focusMs: number;
    awayMs: number;
    idleMs: number;
    tabSwitches: number;
    quizRetries: number;
    rewatches: number;
  };
  timeline: EngagementEvent[];
}

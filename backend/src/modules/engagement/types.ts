export const ENGAGEMENT_TYPES = {
  Service: Symbol.for('EngagementService'),
  Store: Symbol.for('EngagementStore'),
};

export const EVENT_TYPES = [
  'session_start',
  'session_end',
  'tab_hidden',
  'tab_visible',
  'window_blur',
  'window_focus',
  'idle_start',
  'idle_end',
  'quiz_retry',
  'rewatch',
] as const;
export type EngagementEventType = (typeof EVENT_TYPES)[number];

export const SEVERITIES = ['info', 'warning', 'flag'] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface EngagementEvent {
  /** Client-generated; lets a retried batch be stored only once. */
  id: string;
  type: EngagementEventType;
  severity: Severity;
  /** ISO timestamp from the learner's clock. */
  at: string;
  /** Length of the interval this event closes (away or idle), in ms. */
  durationMs?: number;
}

export interface SessionMeta {
  sessionId: string;
  userId: string;
  courseId: string;
  versionId: string;
  itemId: string;
  /** Tracked time so far, in ms. */
  durationMs: number;
}

export interface ScoreLine {
  signal: 'focus' | 'idle' | 'tab_switches' | 'quiz_retries' | 'rewatches';
  points: number;
  explanation: string;
}

export interface EngagementSummary {
  sessionId: string;
  score: number;
  /** False when nothing has been tracked yet, so the score means nothing. */
  hasData: boolean;
  status: 'good' | 'review' | 'flagged';
  breakdown: ScoreLine[];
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

import { EngagementEvent, EngagementSummary, ScoreLine } from '../types.js';

/** Every weight and threshold in one place, so a score can be audited. */
export const SCORE_RULES = {
  focus: { max: 35, fullPenaltyRatio: 0.3 },
  idle: { max: 20, fullPenaltyRatio: 0.4 },
  tabs: { max: 25, each: 5, free: 1 },
  retries: { max: 10, each: 2.5, free: 2 },
  bands: { good: 80, review: 55 },
};

const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;
const round = (n: number) => Math.round(n * 10) / 10;
/** 0 - x avoids producing -0. */
const lose = (points: number) => 0 - round(points);

export function computeSummary(
  sessionId: string,
  durationMs: number,
  events: EngagementEvent[],
): EngagementSummary {
  const timeline = [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const duration = Math.max(0, durationMs || 0);
  const count = (type: string) => timeline.filter(e => e.type === type).length;
  const total = (...types: string[]) =>
    timeline
      .filter(e => types.includes(e.type))
      .reduce((sum, e) => sum + Math.max(0, e.durationMs ?? 0), 0);

  const awayMs = Math.min(duration, total('tab_visible', 'window_focus'));
  const idleMs = Math.min(duration - awayMs, total('idle_end'));
  const metrics = {
    durationMs: duration,
    focusMs: duration - awayMs - idleMs,
    awayMs,
    idleMs,
    tabSwitches: count('tab_hidden'),
    quizRetries: count('quiz_retry'),
    rewatches: count('rewatch'),
  };

  if (duration === 0) {
    return { sessionId, score: 100, hasData: false, status: 'good', breakdown: [], metrics, timeline };
  }

  const { focus, idle, tabs, retries, bands } = SCORE_RULES;
  const awayRatio = awayMs / duration;
  const idleRatio = idleMs / duration;

  const breakdown: ScoreLine[] = [
    {
      signal: 'focus',
      points: lose(focus.max * Math.min(1, awayRatio / focus.fullPenaltyRatio)),
      explanation: `${minutes(awayMs)} away from the lesson (${Math.round(awayRatio * 100)}% of the session).`,
    },
    {
      signal: 'idle',
      points: lose(idle.max * Math.min(1, idleRatio / idle.fullPenaltyRatio)),
      explanation: `${minutes(idleMs)} with no activity and no video playing (${Math.round(idleRatio * 100)}%).`,
    },
    {
      signal: 'tab_switches',
      points: lose(Math.min(tabs.max, Math.max(0, metrics.tabSwitches - tabs.free) * tabs.each)),
      explanation: `${metrics.tabSwitches} tab switches; the first ${tabs.free} is free.`,
    },
    {
      signal: 'quiz_retries',
      points: lose(Math.min(retries.max, Math.max(0, metrics.quizRetries - retries.free) * retries.each)),
      explanation: `${metrics.quizRetries} quiz retries; the first ${retries.free} are free.`,
    },
    {
      signal: 'rewatches',
      points: 0,
      explanation: `${metrics.rewatches} rewatches. Shown for context; reviewing never costs points.`,
    },
  ];

  const score = Math.max(0, Math.min(100, Math.round(100 + breakdown.reduce((s, l) => s + l.points, 0))));
  const status = score >= bands.good ? 'good' : score >= bands.review ? 'review' : 'flagged';
  return { sessionId, score, hasData: true, status, breakdown, metrics, timeline };
}

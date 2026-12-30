import { describe, expect, it } from 'vitest';
import { getEngagementAbility } from '../controllers/EngagementController.js';
import { subject } from '@casl/ability';
import { MemoryEngagementStore } from '../repositories/MemoryEngagementStore.js';
import { EngagementService } from '../services/EngagementService.js';
import { computeSummary } from '../services/scoreEngine.js';
import { EngagementEvent, EngagementEventType } from '../types.js';

let n = 0;
const event = (type: EngagementEventType, durationMs?: number): EngagementEvent => ({
  id: `e${n++}`,
  type,
  severity: 'info',
  at: new Date(1_000_000 + n).toISOString(),
  durationMs,
});
const TEN_MIN = 600_000;

describe('computeSummary', () => {
  it('gives a focused session full marks', () => {
    const s = computeSummary('s', TEN_MIN, [event('session_start')]);
    expect([s.score, s.status, s.hasData]).toEqual([100, 'good', true]);
  });

  it('flags heavy tab switching and caps that penalty', () => {
    const events = Array.from({ length: 12 }, () => [
      event('tab_hidden'),
      event('tab_visible', 20_000),
    ]).flat();
    const s = computeSummary('s', TEN_MIN, events);
    expect(s.breakdown.find(l => l.signal === 'tab_switches')?.points).toBe(-25);
    expect([s.score, s.status]).toEqual([40, 'flagged']);
  });

  it('deducts for idle timeouts', () => {
    const s = computeSummary('s', TEN_MIN, [event('idle_end', 240_000)]);
    expect([s.score, s.metrics.focusMs]).toEqual([80, 360_000]);
  });

  it('never penalises rewatching', () => {
    expect(computeSummary('s', TEN_MIN, [event('rewatch'), event('rewatch')]).score).toBe(100);
  });

  it('reports no data for zero duration', () => {
    const s = computeSummary('s', 0, [event('tab_hidden')]);
    expect([s.hasData, s.score, s.breakdown]).toEqual([false, 100, []]);
  });

  it('handles empty events and impossible durations', () => {
    expect(computeSummary('s', TEN_MIN, []).score).toBe(100);
    const s = computeSummary('s', 1000, [event('tab_visible', 9000), event('idle_end', 9000)]);
    expect([s.metrics.awayMs, s.metrics.idleMs, s.metrics.focusMs]).toEqual([1000, 0, 0]);
  });
});

describe('EngagementService', () => {
  const meta = { sessionId: 's', userId: 'a', courseId: 'c', versionId: 'v', itemId: 'i', durationMs: 5000 };

  it('stores a retried batch once and never shrinks duration', async () => {
    const service = new EngagementService(new MemoryEngagementStore());
    const batch = [event('tab_hidden')];
    expect(await service.record(meta, batch)).toEqual({ accepted: 1 });
    expect(await service.record({ ...meta, durationMs: 10 }, batch)).toEqual({ accepted: 0 });
    expect((await service.getSession('s')).durationMs).toBe(5000);
  });

  it('refuses writes to another user’s session', async () => {
    const service = new EngagementService(new MemoryEngagementStore());
    await service.record(meta, []);
    await expect(service.record({ ...meta, userId: 'b' }, [])).rejects.toThrow('another user');
  });

  it('limits who can view a session', () => {
    const can = (userId: string, role: any, cohortIds: string[] | null = null) =>
      getEngagementAbility({
        userId,
        globalRole: 'user',
        enrollments: [{ courseId: 'c', versionId: 'v', role, cohortIds }],
      }).can('view', subject('EngagementSession', { ...meta }));
    expect(can('a', 'STUDENT')).toBe(true);
    expect(can('b', 'STUDENT')).toBe(false);
    expect(can('b', 'INSTRUCTOR')).toBe(true);
    expect(can('b', 'TA', ['x'])).toBe(false);
  });
});

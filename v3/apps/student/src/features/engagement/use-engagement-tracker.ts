import { useCallback, useEffect, useRef, useState } from 'react';

import { sendEvents } from './engagement-api';
import type {
  EngagementEvent,
  EngagementEventType,
  EventBatch,
  Severity,
} from './types';

export interface TrackerOptions {
  courseId: string;
  versionId: string;
  itemId: string;
  enabled: boolean;
  /** Watching a video needs no mouse or keyboard, so it is never idle. */
  mediaPlaying?: boolean;
  idleAfterMs?: number;
  flushEveryMs?: number;
  send?: (batch: EventBatch) => Promise<unknown>;
}

const ACTIVITY = [
  'mousemove',
  'mousedown',
  'keydown',
  'wheel',
  'scroll',
  'touchstart',
] as const;
const LONG_AWAY_MS = 60_000;

export function useEngagementTracker({
  courseId,
  versionId,
  itemId,
  enabled,
  mediaPlaying = false,
  idleAfterMs = 60_000,
  flushEveryMs = 10_000,
  send = sendEvents,
}: TrackerOptions) {
  const [sessionId] = useState(() => crypto.randomUUID());
  const queue = useRef<EngagementEvent[]>([]);
  const elapsed = useRef(0);
  const startedAt = useRef<number | null>(null);
  const playing = useRef(mediaPlaying);
  const sender = useRef(send);
  const activity = useRef<() => void>(() => undefined);

  useEffect(() => {
    sender.current = send;
  }, [send]);

  const emit = useCallback(
    (
      type: EngagementEventType,
      severity: Severity = 'info',
      durationMs?: number,
    ) => {
      if (startedAt.current === null) return;
      queue.current.push({
        id: crypto.randomUUID(),
        type,
        severity,
        at: new Date().toISOString(),
        ...(durationMs !== undefined && { durationMs: Math.round(durationMs) }),
      });
    },
    [],
  );

  const flush = useCallback(async () => {
    const events = queue.current.splice(0, 100);
    const running =
      startedAt.current === null ? 0 : Date.now() - startedAt.current;
    try {
      await sender.current({
        sessionId,
        courseId,
        versionId,
        itemId,
        durationMs: Math.round(elapsed.current + running),
        events,
      });
    } catch {
      // Keep the events for the next attempt; the server ignores duplicates.
      queue.current.unshift(...events);
    }
  }, [sessionId, courseId, versionId, itemId]);

  useEffect(() => {
    playing.current = mediaPlaying;
    activity.current();
  }, [mediaPlaying]);

  useEffect(() => {
    if (!enabled) return;
    startedAt.current = Date.now();
    let hiddenAt: number | null = null;
    let blurredAt: number | null = null;
    let idleAt: number | null = null;
    let timer: number | undefined;

    const endIdle = () => {
      if (idleAt === null) return;
      emit('idle_end', 'info', Date.now() - idleAt);
      idleAt = null;
    };
    const armIdle = () => {
      window.clearTimeout(timer);
      if (playing.current || hiddenAt !== null || blurredAt !== null) return;
      timer = window.setTimeout(() => {
        idleAt = Date.now();
        emit('idle_start', 'warning');
      }, idleAfterMs);
    };
    const onActivity = () => {
      endIdle();
      armIdle();
    };
    const endBlur = () => {
      if (blurredAt === null) return;
      const away = Date.now() - blurredAt;
      blurredAt = null;
      emit('window_focus', away >= LONG_AWAY_MS ? 'flag' : 'info', away);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (hiddenAt !== null) return;
        endIdle();
        endBlur(); // from here the time counts as hidden, not twice
        hiddenAt = Date.now();
        window.clearTimeout(timer);
        emit('tab_hidden', 'warning');
        void flush();
      } else if (hiddenAt !== null) {
        const away = Date.now() - hiddenAt;
        hiddenAt = null;
        emit('tab_visible', away >= LONG_AWAY_MS ? 'flag' : 'info', away);
        armIdle();
      }
    };
    const onBlur = () => {
      // Wait a tick: clicking the YouTube iframe blurs the window but the learner has not left.
      window.setTimeout(() => {
        if (
          startedAt.current === null ||
          hiddenAt !== null ||
          blurredAt !== null
        )
          return;
        if (
          document.visibilityState === 'hidden' ||
          document.activeElement?.tagName === 'IFRAME'
        )
          return;
        endIdle();
        blurredAt = Date.now();
        window.clearTimeout(timer);
        emit('window_blur', 'warning');
      });
    };
    const onFocus = () => {
      endBlur();
      armIdle();
    };

    activity.current = onActivity;
    ACTIVITY.forEach((name) =>
      window.addEventListener(name, onActivity, {
        passive: true,
        capture: true,
      }),
    );
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    emit('session_start');
    armIdle();
    const interval = window.setInterval(() => void flush(), flushEveryMs);

    return () => {
      ACTIVITY.forEach((name) =>
        window.removeEventListener(name, onActivity, { capture: true }),
      );
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.clearTimeout(timer);
      window.clearInterval(interval);
      activity.current = () => undefined;
      // Close any open interval so its time is not lost.
      endIdle();
      endBlur();
      if (hiddenAt !== null) emit('tab_visible', 'info', Date.now() - hiddenAt);
      emit('session_end');
      elapsed.current += Date.now() - (startedAt.current ?? Date.now());
      startedAt.current = null;
      void flush();
    };
  }, [enabled, idleAfterMs, flushEveryMs, emit, flush]);

  const recordQuizRetry = useCallback(
    () => emit('quiz_retry', 'warning'),
    [emit],
  );
  const recordRewatch = useCallback(() => emit('rewatch'), [emit]);

  return { sessionId, recordQuizRetry, recordRewatch };
}

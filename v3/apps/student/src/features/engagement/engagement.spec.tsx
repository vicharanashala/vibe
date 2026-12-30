import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';

import { fetchSummary } from './engagement-api';
import { EngagementDashboard } from './engagement-dashboard';
import { EngagementTimeline } from './engagement-timeline';
import type { EventBatch } from './types';
import { useEngagementTracker } from './use-engagement-tracker';

vi.mock('./engagement-api', () => ({
  sendEvents: vi.fn(),
  fetchSummary: vi.fn(),
}));

const setVisibility = (state: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
};

function track(mediaPlaying = false) {
  const send = vi.fn((_batch: EventBatch) => Promise.resolve());
  const hook = renderHook(() =>
    useEngagementTracker({
      courseId: 'c',
      versionId: 'v',
      itemId: 'i',
      enabled: true,
      mediaPlaying,
      send,
    }),
  );
  const events = () => send.mock.calls.flatMap(([batch]) => batch.events);
  return { ...hook, send, events };
}

describe('useEngagementTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('counts one away interval when blur and hidden both fire', async () => {
    const { unmount, events } = track();
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      setVisibility('hidden');
      await vi.advanceTimersByTimeAsync(5_000);
      setVisibility('visible');
    });
    unmount();
    expect(events().map((e) => e.type)).toEqual([
      'session_start',
      'tab_hidden',
      'tab_visible',
      'session_end',
    ]);
    expect(events()[2].durationMs).toBe(5_000);
  });

  it('marks idle time, but not while a video plays', async () => {
    const idle = track();
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    idle.unmount();
    expect(idle.events().find((e) => e.type === 'idle_end')?.durationMs).toBe(
      30_000,
    );

    const watching = track(true);
    await act(() => vi.advanceTimersByTimeAsync(90_000));
    watching.unmount();
    expect(watching.events().some((e) => e.type === 'idle_start')).toBe(false);
  });

  it('ignores focus moving into the video iframe', async () => {
    const iframe = document.body.appendChild(document.createElement('iframe'));
    iframe.focus();
    const { unmount, events } = track();
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      await vi.advanceTimersByTimeAsync(10);
    });
    unmount();
    iframe.remove();
    expect(events().some((e) => e.type === 'window_blur')).toBe(false);
  });

  it('retries a failed batch', async () => {
    const { send, unmount } = track();
    send.mockRejectedValueOnce(new Error('offline'));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(send.mock.calls[1][0].events[0].type).toBe('session_start');
    unmount();
  });
});

describe('EngagementTimeline', () => {
  it('filters by severity', () => {
    render(
      <EngagementTimeline
        events={[
          {
            id: '1',
            type: 'tab_hidden',
            severity: 'warning',
            at: new Date().toISOString(),
          },
          {
            id: '2',
            type: 'rewatch',
            severity: 'info',
            at: new Date().toISOString(),
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByText('Warnings'));
    expect(screen.queryByText('Rewatched the lesson')).toBeNull();
    expect(screen.getByText('Switched to another tab')).toBeTruthy();
    fireEvent.click(screen.getByText('Flags'));
    expect(screen.getByText('No events match this filter.')).toBeTruthy();
  });
});

describe('EngagementDashboard', () => {
  const show = () =>
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <EngagementDashboard sessionId="s" />
      </QueryClientProvider>,
    );

  it('shows loading, then the error state', async () => {
    vi.mocked(fetchSummary).mockRejectedValueOnce(
      new Error('Session not found'),
    );
    show();
    expect(screen.getByRole('status')).toBeTruthy();
    expect(await screen.findByText('Session not found')).toBeTruthy();
  });

  it('shows the empty state', async () => {
    vi.mocked(fetchSummary).mockResolvedValueOnce({ hasData: false } as never);
    show();
    expect(await screen.findByText(/Nothing has been tracked/)).toBeTruthy();
  });
});

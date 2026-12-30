import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

import type { EngagementEvent, EngagementEventType } from './types';

const LABELS: Record<EngagementEventType, string> = {
  session_start: 'Lesson opened',
  session_end: 'Lesson closed',
  tab_hidden: 'Switched to another tab',
  tab_visible: 'Returned to the tab',
  window_blur: 'Moved to another window',
  window_focus: 'Returned to the window',
  idle_start: 'Went idle',
  idle_end: 'Active again',
  quiz_retry: 'Retried the quiz',
  rewatch: 'Rewatched the lesson',
};

type Filter = 'all' | 'warning' | 'flag';

export function EngagementTimeline({ events }: { events: EngagementEvent[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = events.filter((e) => filter === 'all' || e.severity === filter);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Session timeline</h2>
        <ToggleGroup
          variant="outline"
          aria-label="Filter events"
          value={[filter]}
          onValueChange={(value) => value[0] && setFilter(value[0] as Filter)}
        >
          <ToggleGroupItem value="all">All events</ToggleGroupItem>
          <ToggleGroupItem value="warning">Warnings</ToggleGroupItem>
          <ToggleGroupItem value="flag">Flags</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No events match this filter.
        </p>
      ) : (
        <ol className="divide-y">
          {shown.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2 text-sm">
              <time
                dateTime={e.at}
                className="text-muted-foreground w-24 shrink-0 tabular-nums"
              >
                {new Date(e.at).toLocaleTimeString()}
              </time>
              <span className="flex-1">
                {LABELS[e.type]}
                {e.durationMs !== undefined &&
                  ` after ${Math.round(e.durationMs / 1000)} s`}
              </span>
              <Badge
                variant={
                  e.severity === 'flag'
                    ? 'destructive'
                    : e.severity === 'warning'
                      ? 'secondary'
                      : 'outline'
                }
              >
                {e.severity}
              </Badge>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

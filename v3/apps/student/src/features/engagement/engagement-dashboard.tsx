import { useQuery } from '@tanstack/react-query';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { fetchSummary } from './engagement-api';
import { EngagementTimeline } from './engagement-timeline';

const STATUS = {
  good: { label: 'Good', tone: 'text-emerald-700 dark:text-emerald-400' },
  review: { label: 'Review', tone: 'text-amber-700 dark:text-amber-400' },
  flagged: { label: 'Flagged', tone: 'text-destructive' },
};

const clock = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

export function EngagementDashboard({ sessionId }: { sessionId: string }) {
  const query = useQuery({
    queryKey: ['engagement', sessionId],
    queryFn: () => fetchSummary(sessionId),
    refetchInterval: 10_000,
  });

  const frame = (body: React.ReactNode) => (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">Engagement report</h1>
      {body}
    </main>
  );

  if (query.isPending) {
    return frame(
      <div role="status" aria-label="Loading report" className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>,
    );
  }
  // A failed background refresh keeps the last good report on screen.
  if (!query.data) {
    return frame(
      <Alert variant="destructive">
        <AlertTitle>We couldn’t load this report</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>{query.error?.message}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>,
    );
  }

  const { score, status, hasData, breakdown, metrics, timeline } = query.data;
  if (!hasData) {
    return frame(
      <p className="text-muted-foreground">
        Nothing has been tracked in this session yet.
      </p>,
    );
  }

  const cards = [
    ['Focus time', clock(metrics.focusMs)],
    ['Tab switches', metrics.tabSwitches],
    ['Idle time', clock(metrics.idleMs)],
    ['Quiz retries', metrics.quizRetries],
  ];

  return frame(
    <>
      <Card>
        <CardHeader>
          <CardTitle>Engagement and integrity score</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p
            className={`text-5xl font-semibold tabular-nums ${STATUS[status].tone}`}
          >
            {score} <span className="text-xl">{STATUS[status].label}</span>
          </p>
          <ul className="space-y-1 text-sm">
            {breakdown.map((line) => (
              <li key={line.signal} className="flex gap-3">
                <span className="w-10 shrink-0 tabular-nums">
                  {line.points}
                </span>
                <span>{line.explanation}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-sm">
            These signals come from the browser. They are a reason to look
            closer, not proof of cheating.
          </p>
        </CardContent>
      </Card>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(([label, value]) => (
          <Card key={label}>
            <CardContent>
              <dt className="text-muted-foreground text-sm">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
            </CardContent>
          </Card>
        ))}
      </dl>
      <EngagementTimeline events={timeline} />
    </>,
  );
}

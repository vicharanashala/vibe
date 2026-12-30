import { ApiError } from '@vibe/api';

import { env } from '@/lib/env';
import { auth } from '@/lib/firebase';

import type { EngagementSummary, EventBatch } from './types';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  const response = await fetch(`${env.apiBaseUrl}/api/engagement${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body?.message ?? `Request failed (${response.status})`,
      body,
    );
  }
  return body as T;
}

/** keepalive lets the last batch finish while the tab is closing. */
export const sendEvents = (batch: EventBatch) =>
  request<{ accepted: number }>('/events', {
    method: 'POST',
    body: JSON.stringify(batch),
    keepalive: true,
  });

export const fetchSummary = (sessionId: string) =>
  request<EngagementSummary>(
    `/sessions/${encodeURIComponent(sessionId)}/summary`,
  );

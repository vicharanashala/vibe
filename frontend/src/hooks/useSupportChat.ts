import { useCallback } from 'react';
import {
  ChatMessageResponse,
  EscalateQuestionRequest,
  SupportQuestionsResponse,
} from '@/modules/supportChat/types';
import { useAuthStore } from '@/store/auth-store';

// VITE_BASE_URL already ends in the API prefix (e.g. http://localhost:4001/api),
// which is why paths below start at the resource, not at /api.
const API_BASE = import.meta.env.VITE_BASE_URL ?? '';

const nonEmptyString = (value?: string | null): string | undefined => {
  if (typeof value !== 'string') return undefined;
  return value.trim().length > 0 ? value : undefined;
};

export const normalizeUserId = (uid?: string | null): string | undefined =>
  nonEmptyString(uid);

export const getVerifiedUserId = (): string | null => {
  const { isAuthenticated, user } = useAuthStore.getState();
  if (!isAuthenticated) {
    return null;
  }
  return normalizeUserId(user?.uid) ?? null;
};

export const isSameAuthenticatedUser = (expectedUserId?: string): boolean => {
  const currentUserId = getVerifiedUserId();
  const validExpected = normalizeUserId(expectedUserId);
  return (
    currentUserId !== null &&
    validExpected !== undefined &&
    currentUserId === validExpected
  );
};

const authHeaders = (expectedUserId?: string): Record<string, string> => {
  const currentUserId = getVerifiedUserId();
  if (!currentUserId) {
    throw new Error('Authenticated user identity is missing');
  }
  if (expectedUserId !== undefined) {
    const validExpected = normalizeUserId(expectedUserId);
    if (!validExpected || validExpected !== currentUserId) {
      throw new Error('Authenticated user mismatch');
    }
  }
  const activeToken =
    nonEmptyString(useAuthStore.getState().token) ??
    nonEmptyString(localStorage.getItem('firebase-auth-token'));
  if (!activeToken) {
    throw new Error('Authentication token is missing');
  }
  return { Authorization: `Bearer ${activeToken}` };
};

export default function useSupportChat() {
  const sendMessage = useCallback(
    async (
      question: string,
      courseId?: string,
      courseVersionId?: string,
      cohortId?: string,
      expectedUserId?: string
    ): Promise<ChatMessageResponse> => {
      const headers = authHeaders(expectedUserId);
      const queryParams = new URLSearchParams();
      if (courseId) queryParams.append('courseId', courseId);
      if (courseVersionId) queryParams.append('courseVersionId', courseVersionId);
      if (cohortId) queryParams.append('cohortId', cohortId);

      const response = await fetch(
        `${API_BASE}/support/chat/message?${queryParams.toString()}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify({
            question,
            context: {
              page: window.location.pathname,
            },
          }),
        }
      );

      if (!response.ok) {
        throw new Error(`Chat API error: ${response.statusText}`);
      }

      return response.json();
    },
    []
  );

  const getHistory = useCallback(
    async (
      limit: number = 50,
      expectedUserId?: string
    ): Promise<SupportQuestionsResponse> => {
      const response = await fetch(
        `${API_BASE}/support/chat/history?limit=${limit}`,
        {
          headers: authHeaders(expectedUserId),
        }
      );

      if (!response.ok) {
        throw new Error(`History API error: ${response.statusText}`);
      }

      return response.json();
    },
    []
  );

  const getQuestion = useCallback(
    async (questionId: string, expectedUserId?: string) => {
      const response = await fetch(`${API_BASE}/support/chat/${questionId}`, {
        headers: authHeaders(expectedUserId),
      });

      if (!response.ok) {
        throw new Error(`Question API error: ${response.statusText}`);
      }

      return response.json();
    },
    []
  );

  /**
   * Files a technical-issue report against a question the assistant could not
   * answer. Resubmitting replaces the earlier report rather than opening a
   * second ticket.
   */
  const submitEscalation = useCallback(
    async (
      questionId: string,
      request: EscalateQuestionRequest,
      expectedUserId?: string
    ) => {
      const response = await fetch(
        `${API_BASE}/support/chat/${questionId}/escalate`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(expectedUserId),
          },
          body: JSON.stringify(request),
        }
      );

      if (!response.ok) {
        throw new Error(`Escalation API error: ${response.statusText}`);
      }

      return response.json();
    },
    []
  );

  const rateResolution = useCallback(
    async (
      questionId: string,
      rating: 'helpful' | 'not_helpful',
      expectedUserId?: string
    ) => {
      const response = await fetch(
        `${API_BASE}/support/chat/${questionId}/rate`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(expectedUserId),
          },
          body: JSON.stringify({ rating }),
        }
      );

      if (!response.ok) {
        throw new Error(`Rate API error: ${response.statusText}`);
      }

      return response.json();
    },
    []
  );

  return {
    sendMessage,
    getHistory,
    getQuestion,
    submitEscalation,
    rateResolution,
  };
}

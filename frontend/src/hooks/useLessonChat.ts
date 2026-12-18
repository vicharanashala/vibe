import { useCallback } from 'react';

// VITE_BASE_URL already ends in the API prefix (e.g. http://localhost:4001/api),
// which is why the path below starts at the resource, not at /api.
const API_BASE = import.meta.env.VITE_BASE_URL ?? '';

const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem('firebase-auth-token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/**
 * The lesson the student is looking at. Course, version and item ids are
 * required so the backend can authorize the request against that exact lesson.
 */
export interface LessonChatContext {
  courseId: string;
  courseVersionId: string;
  itemId: string;
  cohortId?: string;
  moduleId?: string;
  sectionId?: string;
  /** Display-only; never sent to the API. */
  lessonTitle?: string;
}

export interface LessonChatResponse {
  response: string;
  courseId: string;
  courseVersionId: string;
  itemId: string;
}

const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    const body = await response.json();
    const message = body?.message ?? body?.error;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message) && message.length) return message.join(', ');
  } catch {
    // The server did not return JSON; fall back to the status text below.
  }
  return response.statusText || `Request failed (${response.status})`;
};

/**
 * Dedicated client for the lesson-aware AI companion.
 *
 * This is intentionally separate from useSupportChat: the support-chat send
 * path writes to the support question queue and escalates unanswered questions
 * to an admin, while lesson chat is a stateless explanation of the current
 * lesson.
 */
export default function useLessonChat() {
  const sendMessage = useCallback(
    async (
      question: string,
      context: LessonChatContext
    ): Promise<LessonChatResponse> => {
      const response = await fetch(`${API_BASE}/support/chat/lesson`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          question,
          context: {
            courseId: context.courseId,
            courseVersionId: context.courseVersionId,
            itemId: context.itemId,
            ...(context.cohortId ? { cohortId: context.cohortId } : {}),
            ...(context.moduleId ? { moduleId: context.moduleId } : {}),
            ...(context.sectionId ? { sectionId: context.sectionId } : {}),
          },
        }),
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      return response.json();
    },
    []
  );

  return { sendMessage };
}

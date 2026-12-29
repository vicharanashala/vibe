import {
  ISupportQuestion,
  SupportQuestionStatus,
  SupportQuestionsResponse,
} from '@/modules/supportChat/types';
import { isSameAuthenticatedUser } from '@/hooks/useSupportChat';

export interface ChatMessage {
  id: string;
  type: 'user' | 'bot';
  text: string;
  timestamp: Date;
  faqId?: string;
  isFromFAQ?: boolean;
  confidence?: number;
  isEscalated?: boolean;
  source?: string;
  canRate?: boolean;
  questionId?: string;
  hasEscalationReport?: boolean;
}

export const ESCALATED_FALLBACK_TEXT =
  "I'm not sure about that. Let me connect you with our support team. They'll review your question and get back to you soon.";

export const PENDING_RESPONSE_TEXT =
  'Your question has been received and is awaiting a response.';

/**
 * Converts newest-first question history from GET /support/chat/history into
 * chronological chat bubbles and pre-populates already-rated question IDs.
 */
export function mapHistoryToMessages(questions: ISupportQuestion[]): {
  messages: ChatMessage[];
  ratedQuestionIds: Set<string>;
} {
  const ordered = [...questions].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  const messages: ChatMessage[] = [];
  const ratedQuestionIds = new Set<string>();

  ordered.forEach((item, index) => {
    const key = item._id ?? `history-${index}`;

    messages.push({
      id: `${key}-user`,
      type: 'user',
      text: item.question,
      timestamp: new Date(item.createdAt),
    });

    if (item._id && item.resolutionRating) {
      ratedQuestionIds.add(item._id);
    }

    if (item.matchedFaqId) {
      messages.push({
        id: `${key}-faq`,
        type: 'bot',
        text: item.faqAnswer ?? 'This question was answered from our FAQ.',
        timestamp: new Date(item.createdAt),
        faqId: item.matchedFaqId,
        isFromFAQ: true,
        confidence: item.confidenceScore,
        isEscalated: false,
        source: item.faqSource,
        canRate: Boolean(item._id && !item.resolutionRating),
        questionId: item._id,
      });
    }

    if (item.adminResponse) {
      messages.push({
        id: `${key}-admin`,
        type: 'bot',
        text: item.adminResponse.response,
        timestamp: new Date(item.adminResponse.responseAt),
        isFromFAQ: false,
        isEscalated: false,
        source: 'Support Team',
        canRate: Boolean(item._id && !item.resolutionRating && !item.matchedFaqId),
        questionId: item._id,
      });
      return;
    }

    if (!item.matchedFaqId) {
      switch (item.status) {
        case SupportQuestionStatus.RESOLVED:
          messages.push({
            id: `${key}-resolved`,
            type: 'bot',
            text: 'This support request has been marked as resolved.',
            timestamp: new Date(item.updatedAt || item.createdAt),
            isFromFAQ: false,
            isEscalated: false,
            questionId: item._id,
          });
          break;
        case SupportQuestionStatus.ESCALATED:
          messages.push({
            id: `${key}-escalated`,
            type: 'bot',
            text: ESCALATED_FALLBACK_TEXT,
            timestamp: new Date(item.createdAt),
            isFromFAQ: false,
            isEscalated: true,
            questionId: item._id,
            hasEscalationReport: Boolean(item.escalation),
          });
          break;
        case SupportQuestionStatus.ANSWERED:
          messages.push({
            id: `${key}-answered`,
            type: 'bot',
            text: 'This question has been answered.',
            timestamp: new Date(item.updatedAt || item.createdAt),
            isFromFAQ: false,
            isEscalated: false,
            questionId: item._id,
          });
          break;
        case SupportQuestionStatus.PENDING:
        default:
          messages.push({
            id: `${key}-pending`,
            type: 'bot',
            text: PENDING_RESPONSE_TEXT,
            timestamp: new Date(item.createdAt),
            isFromFAQ: false,
            isEscalated: false,
            questionId: item._id,
          });
          break;
      }
    }
  });

  return { messages, ratedQuestionIds };
}

export function isActiveUserSession(
  isMounted: boolean,
  currentEpoch: number,
  requestEpoch: number,
  ownerUserId?: string
): boolean {
  return (
    isMounted &&
    currentEpoch === requestEpoch &&
    isSameAuthenticatedUser(ownerUserId)
  );
}

export interface LoadValidatedHistoryOptions {
  ownerUserId: string;
  requestEpoch: number;
  sessionEpochRef: { current: number };
  isMountedRef: { current: boolean };
  isCancelled: () => boolean;
  getHistory: (
    limit?: number,
    expectedUserId?: string
  ) => Promise<SupportQuestionsResponse>;
  onSuccess: (mapped: ReturnType<typeof mapHistoryToMessages>) => void;
  onError: (error: unknown) => void;
  onFinish: () => void;
}

/**
 * Fetches support chat history for a verified user and discards any result if
 * the session changes, logs out, or unmounts before completion.
 */
export async function loadValidatedChatHistory({
  ownerUserId,
  requestEpoch,
  sessionEpochRef,
  isMountedRef,
  isCancelled,
  getHistory,
  onSuccess,
  onError,
  onFinish,
}: LoadValidatedHistoryOptions): Promise<void> {
  const isStillActive = () =>
    !isCancelled() &&
    isActiveUserSession(
      isMountedRef.current,
      sessionEpochRef.current,
      requestEpoch,
      ownerUserId
    );

  if (!isStillActive()) {
    return;
  }

  try {
    const data = await getHistory(50, ownerUserId);
    if (!isStillActive()) {
      return;
    }
    onSuccess(mapHistoryToMessages(data?.questions ?? []));
  } catch (error) {
    if (!isStillActive()) {
      return;
    }
    onError(error);
  } finally {
    if (isStillActive()) {
      onFinish();
    }
  }
}

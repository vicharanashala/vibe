import type { IQuestionAnswerFeedback } from '@/types/quiz.types';
import { bufferToHex } from './helpers';

export type FeedbackItemLike = Pick<
  IQuestionAnswerFeedback,
  'status' | 'answerFeedback' | 'explanation_text'
> & {
  questionId: string | { buffer: { type: string; data: number[] } };
};

export function normalizeFeedbackQuestionId(
  questionId: string | { buffer: { type: string; data: number[] } },
): string {
  if (typeof questionId === 'object' && questionId !== null && 'buffer' in questionId) {
    return bufferToHex(questionId);
  }
  return String(questionId);
}

/**
 * Returns static explanatory feedback for an incorrect answer only after
 * submission and only when `showExplanationAfterSubmission` is enabled.
 */
export function getIncorrectExplanation(
  feedback: Pick<IQuestionAnswerFeedback, 'status' | 'explanation_text'> | undefined,
  showExplanationAfterSubmission: boolean,
  quizCompleted = true,
): string | undefined {
  if (!quizCompleted || !showExplanationAfterSubmission || !feedback) {
    return undefined;
  }
  if (feedback.status !== 'INCORRECT') {
    return undefined;
  }
  const trimmed = feedback.explanation_text?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Finds the question feedback entry matching `questionId` (handling both
 * string and raw BSON buffer IDs).
 */
export function findQuestionFeedback<T extends FeedbackItemLike>(
  overallFeedback: T[] | undefined,
  questionId: string,
): T | undefined {
  return overallFeedback?.find(
    (feedback) => normalizeFeedbackQuestionId(feedback.questionId) === questionId,
  );
}

/**
 * Returns the map of question IDs that should be expanded automatically on the
 * post-submission review screen so incorrect-answer explanations are visible
 * immediately.
 */
export function getInitialOpenQuestionIds(
  questionIds: string[],
  overallFeedback: FeedbackItemLike[] | undefined,
  showExplanationAfterSubmission: boolean,
): Record<string, boolean> {
  const openIds: Record<string, boolean> = {};
  if (!showExplanationAfterSubmission || !overallFeedback?.length) {
    return openIds;
  }
  for (const id of questionIds) {
    const feedback = findQuestionFeedback(overallFeedback, id);
    if (getIncorrectExplanation(feedback, showExplanationAfterSubmission, true)) {
      openIds[id] = true;
    }
  }
  return openIds;
}

import crypto from 'crypto';
import type {CreateAttemptResponse} from '#quizzes/classes/validators/QuizValidator.js';
import type {IAttempt} from '#quizzes/interfaces/index.js';

const SENSITIVE_QUESTION_FIELDS = [
  'explaination',
  'explanation',
  'correctLotItem',
  'correctLotItems',
  'incorrectLotItems',
  'correctOptionIndex',
  'solutionText',
  'peerCorrectLotItemId',
  'isCorrect',
  'correctAnswer',
  'correctAnswers',
] as const;

/**
 * Unbiased Fisher-Yates shuffle using crypto.randomInt so option positions
 * never exhibit V8 Array.prototype.sort comparator bias.
 */
export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function stripSensitiveKeys<T extends Record<string, any>>(obj: T): T {
  const clone: Record<string, any> = {...obj};
  for (const key of SENSITIVE_QUESTION_FIELDS) {
    if (key in clone) {
      delete clone[key];
    }
  }
  return clone as T;
}

function sanitizeQuestionRenderView<T extends Record<string, any>>(
  question: T,
): T {
  const cleaned: Record<string, any> = stripSensitiveKeys(question);
  if (Array.isArray(cleaned.lotItems)) {
    cleaned.lotItems = cleaned.lotItems.map((lotItem: Record<string, any>) =>
      lotItem && typeof lotItem === 'object'
        ? stripSensitiveKeys(lotItem)
        : lotItem,
    );
  }
  return cleaned as T;
}

/**
 * Strips all answer keys, solutions, and option explanations from a started
 * quiz attempt before returning it to a student.
 */
export function sanitizeStartAttemptResponse(
  attempt: CreateAttemptResponse,
): CreateAttemptResponse {
  if (!attempt || !Array.isArray(attempt.questionRenderViews)) {
    return attempt;
  }
  return {
    ...attempt,
    questionRenderViews: attempt.questionRenderViews.map((q: any) =>
      q && typeof q === 'object' ? sanitizeQuestionRenderView(q) : q,
    ),
  };
}

/**
 * Strips internal grading keys (such as `peerCorrectLotItemId`) and any
 * answer/explanation fields when a student fetches an attempt record.
 */
export function sanitizeGetAttemptResponse(attempt: IAttempt): IAttempt {
  if (!attempt || typeof attempt !== 'object') {
    return attempt;
  }

  const sanitized: Record<string, any> = {...attempt};

  if (Array.isArray(sanitized.questionDetails)) {
    sanitized.questionDetails = sanitized.questionDetails.map(
      (detail: Record<string, any>) =>
        detail && typeof detail === 'object'
          ? stripSensitiveKeys(detail)
          : detail,
    );
  }

  if (Array.isArray(sanitized.questionRenderViews)) {
    sanitized.questionRenderViews = sanitized.questionRenderViews.map(
      (q: Record<string, any>) =>
        q && typeof q === 'object' ? sanitizeQuestionRenderView(q) : q,
    );
  }

  return sanitized as IAttempt;
}

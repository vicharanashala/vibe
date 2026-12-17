import {CreateAttemptResponse} from '#quizzes/classes/validators/QuizValidator.js';
import {sanitizeStartAttemptResponse} from './sanitizeAttemptForStudent.js';

export function hideExplanationForStartAttempt(
  attempt: CreateAttemptResponse,
): CreateAttemptResponse {
  return sanitizeStartAttemptResponse(attempt);
}

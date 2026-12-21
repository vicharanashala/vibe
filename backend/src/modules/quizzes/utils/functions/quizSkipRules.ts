/**
 * A learner may skip a quiz only when the quiz allows skipping and they are
 * on at least this attempt. The server enforces it; the start-attempt
 * response tells the client whether to offer the skip button (`canSkip`).
 */
export const MIN_ATTEMPTS_BEFORE_SKIP = 5;

/** Number of distinct attempts recorded in a learner's quiz metrics. */
export const countDistinctAttempts = (
  attempts: {attemptId: unknown}[] | undefined,
): number => new Set((attempts ?? []).map(a => String(a.attemptId))).size;

export const canSkipQuiz = (
  quiz: {details?: {allowSkip?: boolean}} | null | undefined,
  attemptCount: number,
): boolean =>
  quiz?.details?.allowSkip === true && attemptCount >= MIN_ATTEMPTS_BEFORE_SKIP;

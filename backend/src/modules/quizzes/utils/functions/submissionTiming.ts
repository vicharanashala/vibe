import {IAttempt, ISubmission} from '#quizzes/interfaces/grading.js';
import {IQuestionRenderView} from '#quizzes/question-processing/index.js';

/** Submissions quicker than this, per graded question, are flagged. */
export const MIN_SECONDS_PER_QUESTION = 2;

/** Allowed over the time limit before a submission is flagged as late. */
export const LATE_GRACE_SECONDS = 60;

/** The quiz's time limit in seconds, if every question has one. */
export function totalTimeLimit(
  questions: Pick<IQuestionRenderView, 'timeLimitSeconds'>[],
): number | undefined {
  const limits = questions.map(q => q.timeLimitSeconds);
  if (limits.length === 0 || !limits.every(limit => limit > 0)) {
    return undefined;
  }
  return limits.reduce((total, limit) => total + limit, 0);
}

/**
 * How long an attempt took, for instructors to review. Nothing is refused
 * here: the student app shows no timer, so its students are not told of a limit.
 */
export function submissionTiming(
  attempt: Pick<IAttempt, 'createdAt' | 'questionDetails' | 'timeLimitSeconds'>,
  submittedAt: Date,
): Pick<ISubmission, 'timeTakenSeconds' | 'timingFlag'> {
  // Timing must never stop a submission.
  if (!attempt?.createdAt) return {};
  const timeTakenSeconds =
    (submittedAt.getTime() - attempt.createdAt.getTime()) / 1000;
  const gradedQuestions = attempt.questionDetails.filter(
    q => q.source !== 'STUDENT_GENERATED',
  ).length;

  if (timeTakenSeconds < gradedQuestions * MIN_SECONDS_PER_QUESTION) {
    return {timeTakenSeconds, timingFlag: 'TOO_FAST'};
  }
  if (
    attempt.timeLimitSeconds &&
    timeTakenSeconds > attempt.timeLimitSeconds + LATE_GRACE_SECONDS
  ) {
    return {timeTakenSeconds, timingFlag: 'OVER_TIME'};
  }
  return {timeTakenSeconds};
}

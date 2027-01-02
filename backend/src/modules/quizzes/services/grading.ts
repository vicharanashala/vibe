import {ObjectId} from 'mongodb';
import {instanceToPlain} from 'class-transformer';
import type {
  IGradingResult,
  IQuestionAnswer,
  IQuestionAnswerFeedback,
  IQuestionDetails,
} from '#quizzes/interfaces/grading.js';
import type {IQuestionRenderView} from '#quizzes/question-processing/index.js';
import {QuestionProcessor} from '#quizzes/question-processing/QuestionProcessor.js';
import {QuestionAnswerFeedback} from '#quizzes/classes/transformers/Submission.js';
import type {BaseQuestion} from '#quizzes/classes/transformers/Question.js';
import type {QuizItem} from '#root/modules/courses/classes/transformers/Item.js';
import {
  generateRandomParameterMap,
  getSelectedItemTexts,
  normalizeConcepts,
} from '#quizzes/utils/index.js';
import type {QuestionBankService} from './QuestionBankService.js';

/**
 * Where questions are read from. QuestionService (strict attempts) and a thin
 * QuestionRepository adapter (practice, which must not read quiz_attempts)
 * both fit; `raw` is QuestionService's "return the stored question" flag.
 */
export interface QuestionSource {
  getById(questionId: string, raw?: boolean): Promise<unknown>;
  getByIdWithoutExplanation(
    questionId: string,
    raw?: boolean,
  ): Promise<unknown>;
}

/**
 * Quiz drawing and grading shared by strict attempts (AttemptService) and
 * study-mode practice (PracticeService), so both draw and grade a quiz the
 * same way. Nothing here reads or writes attempts, submissions, quiz metrics
 * or progress: callers own their storage.
 */

/**
 * Draws a quiz's graded questions: each bank's questions picked and shuffled
 * by QuestionBankService.getQuestions, parameterised questions given a fresh
 * random parameter map. Student-contributed (peer) questions are not drawn
 * here; AttemptService adds one to strict attempts only.
 */
export async function drawQuizQuestions(
  quiz: QuizItem,
  deps: {
    questionBankService: Pick<QuestionBankService, 'getQuestions'>;
    questionService: Pick<QuestionSource, 'getByIdWithoutExplanation'>;
  },
): Promise<{
  questionDetails: IQuestionDetails[];
  questionRenderViews: IQuestionRenderView[];
}> {
  const questionsBankRefs = quiz.details.questionBankRefs || [];
  const selectedQuestionIds: string[] = [];

  for (const questionBankRef of questionsBankRefs) {
    const questionIdsForBank =
      await deps.questionBankService.getQuestions(questionBankRef);
    selectedQuestionIds.push(...questionIdsForBank);
  }

  const questionDetails: IQuestionDetails[] = [];
  const questionRenderViews: IQuestionRenderView[] = [];

  for (const questionId of selectedQuestionIds) {
    const question = (await deps.questionService.getByIdWithoutExplanation(
      questionId,
      true,
    )) as BaseQuestion;
    const questionDetail: IQuestionDetails = {
      questionId: new ObjectId(questionId),
      parameterMap: question.isParameterized
        ? generateRandomParameterMap(question.parameters)
        : null,
    };
    questionDetails.push(questionDetail);
    questionRenderViews.push(
      new QuestionProcessor(question).render(questionDetail.parameterMap),
    );
  }

  return {questionDetails, questionRenderViews};
}

/**
 * Grades `answers` against the questions drawn for an attempt. Peer
 * (STUDENT_GENERATED) questions are ungraded; every graded question must be
 * answered for a pass. Moved unchanged from AttemptService._grade.
 */
export async function gradeAnswers(
  quiz: QuizItem,
  questionDetails: IQuestionDetails[],
  answers: IQuestionAnswer[],
  questionService: Pick<QuestionSource, 'getById'>,
): Promise<IGradingResult> {
  const feedbacks: IQuestionAnswerFeedback[] = [];
  let totalScore = 0;
  let totalMaxScore = 0;

  // Phase 3: peer-contributed (STUDENT_GENERATED) questions are ungraded.
  // Pre-compute their ids so we can skip them everywhere below.
  const peerQuestionIds = new Set(
    questionDetails
      .filter(qd => qd.source === 'STUDENT_GENERATED')
      .map(qd => qd.questionId.toString()),
  );

  // Calculate totalMaxScore from graded questions in the attempt only
  for (const questionDetail of questionDetails) {
    if (questionDetail.source === 'STUDENT_GENERATED') continue;
    const question = (await questionService.getById(
      questionDetail.questionId.toString(),
      true,
    )) as BaseQuestion;
    totalMaxScore +=
      typeof question.points === 'number' && question.points > 0
        ? question.points
        : 1;
  }

  // Now grade only the answered, graded (non-peer) questions
  for (const answer of answers) {
    if (peerQuestionIds.has(answer.questionId.toString())) continue;
    const question = (await questionService.getById(
      answer.questionId.toString(),
      true,
    )) as BaseQuestion;

    // to get selected answers in text
    const selectedAnswerTexts = getSelectedItemTexts(question, answer.answer);

    //Find parameter map for the question
    const questionDetail = questionDetails.find(
      qd => qd.questionId.toString() === answer.questionId.toString(),
    );
    const parameterMap = questionDetail?.parameterMap;
    const feedback: IQuestionAnswerFeedback = await new QuestionProcessor(
      question,
    ).grade(answer.answer, quiz, parameterMap, selectedAnswerTexts);
    feedback.concepts = normalizeConcepts((question as BaseQuestion).concepts);
    feedback.points = typeof question.points === 'number' ? question.points : 0;
    const res = instanceToPlain(new QuestionAnswerFeedback(feedback));
    feedbacks.push(res as IQuestionAnswerFeedback);
    totalScore += feedback.score;
  }

  // Completion check: every graded (non-peer) question must have an answer.
  // Peer-contributed questions are optional and don't affect completion.
  const requiredAnswerCount = questionDetails.length - peerQuestionIds.size;
  const submittedNonPeerAnswers = answers.filter(
    a => !peerQuestionIds.has(a.questionId.toString()),
  ).length;
  if (submittedNonPeerAnswers !== requiredAnswerCount) {
    return {
      gradingStatus: 'FAILED',
      overallFeedback: feedbacks,
      totalMaxScore,
      totalScore,
      gradedAt: new Date(),
      gradedBy: 'system',
    };
  }

  const effectivePassThreshold =
    process.env.E2E_TESTING === 'true' ? 0 : quiz.details.passThreshold;

  // If totalMaxScore is zero (e.g. quiz with only peer questions), treat as PASSED.
  const passed =
    totalMaxScore === 0 || totalScore / totalMaxScore >= effectivePassThreshold;
  return {
    gradingStatus: passed ? 'PASSED' : 'FAILED',
    overallFeedback: feedbacks,
    totalMaxScore,
    totalScore,
    gradedAt: new Date(),
    gradedBy: 'system',
  };
}

/**
 * What a student is shown after submitting, per the quiz's own settings:
 * score and pass/fail only with showScoreAfterSubmission, per-question
 * feedback only with showCorrectAnswersAfterSubmission or
 * showExplanationAfterSubmission.
 */
export function buildGradingResult(
  quiz: QuizItem,
  grading: IGradingResult,
): Partial<IGradingResult> {
  const result: Partial<IGradingResult> = {};
  if (quiz.details.showScoreAfterSubmission) {
    result.totalScore = grading.totalScore;
    result.totalMaxScore = grading.totalMaxScore;
    result.gradingStatus = grading.gradingStatus;
  }

  if (
    quiz.details.showCorrectAnswersAfterSubmission ||
    quiz.details.showExplanationAfterSubmission
  ) {
    result.overallFeedback = grading.overallFeedback;
  }

  return result;
}

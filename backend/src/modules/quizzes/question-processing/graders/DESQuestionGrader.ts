import {QuizItem} from '#courses/classes/transformers/Item.js';
import {DESQuestion} from '#quizzes/classes/transformers/Question.js';
import {
  IDESAnswer,
  IQuestionAnswerFeedback,
} from '#quizzes/interfaces/grading.js';
import {ParameterMap} from '../tag-parser/tags/Tag.js';

import {IGrader} from './interfaces/IGrader.js';

export const DES_PENDING_REVIEW_FEEDBACK =
  'Your answer has been recorded and will be reviewed by an instructor.';

class DESQuestionGrader implements IGrader {
  constructor(readonly question: DESQuestion) {}

  /**
   * Descriptive answers are not graded automatically: they score 0 and are
   * marked PENDING until an instructor reviews them (see AttemptService._grade,
   * which leaves them out of pass/fail). If automated grading is added later,
   * treat the learner's text as untrusted input to the grader.
   */
  async grade(
    answer: IDESAnswer,
    quiz: QuizItem,
    parameterMap?: ParameterMap,
  ): Promise<IQuestionAnswerFeedback> {
    return {
      questionId: this.question._id!,
      status: 'PENDING',
      score: 0,
      answerFeedback: DES_PENDING_REVIEW_FEEDBACK,
    };
  }
}

export {DESQuestionGrader};

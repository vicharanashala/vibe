import {
  IAttempt,
  IQuestionDetails,
  IQuestionAnswer,
} from '#quizzes/interfaces/grading.js';
import { ID } from '#root/shared/index.js';
import {ObjectId} from 'mongodb';

class Attempt implements IAttempt {
  _id?: string | ObjectId;
  quizId: string | ObjectId;
  userId: string | ObjectId;
  questionDetails: IQuestionDetails[]; // List of question IDs in the quiz
  answers?: IQuestionAnswer[];
  createdAt: Date;
  updatedAt: Date;
  cohortId?: ID;
  timeLimitSeconds?: number;

  constructor(
    quizId: string | ObjectId,
    userId: string | ObjectId,
    questionDetails: IQuestionDetails[],
    cohortId?: ID,
    timeLimitSeconds?: number,
  ) {
    this.quizId = quizId;
    this.userId = userId;
    this.questionDetails = questionDetails;
    if (cohortId) {
      this.cohortId = cohortId;
    }
    if (timeLimitSeconds) {
      this.timeLimitSeconds = timeLimitSeconds;
    }
    this.createdAt = new Date();
    this.updatedAt = new Date();
  }
}

export {Attempt};

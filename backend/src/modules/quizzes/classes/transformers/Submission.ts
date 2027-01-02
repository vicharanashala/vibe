import {
  ISubmission,
  IGradingResult,
  IQuestionAnswer,
  IQuestionAnswerFeedback,
} from '#quizzes/interfaces/grading.js';
import {
  ObjectIdToString,
  StringToObjectId,
} from '#root/shared/constants/transformerConstants.js';
import { ID } from '#root/shared/index.js';
import {Expose, Transform} from 'class-transformer';
import {ObjectId} from 'mongodb';

class Submission implements ISubmission {
  _id?: string | ObjectId;
  quizId: string | ObjectId;
  userId: string | ObjectId;
  attemptId: string | ObjectId;
  submittedAt: Date;
  gradingResult?: IGradingResult;
  cohortId?: ID;
  conceptMasteryStatus?: 'PENDING' | 'PROCESSING' | 'PROCESSED';
  conceptMasteryProcessedAt?: Date;
  conceptMasteryProcessingStartedAt?: Date;

  constructor(quizId: string | ObjectId, userId: string | ObjectId, attemptId: string | ObjectId, cohortId?: ID) {
    this.quizId = quizId;
    this.userId = userId;
    this.attemptId = attemptId;
    this.submittedAt = new Date();
    this.conceptMasteryStatus = 'PENDING';
    if (cohortId) {
      this.cohortId = cohortId;
    }
  }
}

class QuestionAnswerFeedback implements IQuestionAnswerFeedback {
  @Expose()
  @Transform(ObjectIdToString.transformer, {toPlainOnly: true}) // Convert ObjectId -> string when serializing
  @Transform(StringToObjectId.transformer, {toClassOnly: true}) // Convert string -> ObjectId when deserializing
  questionId: string | ObjectId;

  status: 'CORRECT' | 'INCORRECT' | 'PARTIAL';
  score: number;
  answerFeedback?: string; // Optional feedback for the answer
  concepts?: string[];
  points?: number;

  constructor({
    questionId,
    status,
    score,
    answerFeedback,
    concepts,
    points,
  }: {
    questionId: string | ObjectId;
    status: 'CORRECT' | 'INCORRECT' | 'PARTIAL';
    score: number;
    answerFeedback?: string;
    concepts?: string[];
    points?: number;
  }) {
    this.questionId = questionId;
    this.status = status;
    this.score = score;
    this.answerFeedback = answerFeedback;
    this.concepts = concepts;
    this.points = points;
  }
}

export {Submission, QuestionAnswerFeedback};

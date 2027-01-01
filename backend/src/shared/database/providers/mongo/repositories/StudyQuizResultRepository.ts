import {injectable, inject} from 'inversify';
import {Collection, ObjectId} from 'mongodb';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '../MongoDatabase.js';

/**
 * A student's study result for one quiz in one course version, from their
 * practice attempts in study mode (spec backend/practice-quizzes "Study quiz
 * results"). Written only by practice submissions; strict attempts,
 * submissions, quiz metrics, progress, leaderboards, HP and certificates never
 * read or write it.
 */
export interface IStudyQuizResult {
  _id?: ObjectId;
  userId: ObjectId;
  courseId: ObjectId;
  courseVersionId: ObjectId;
  quizId: ObjectId;
  submissions: number;
  bestScore: number;
  latestScore: number;
  maxScore: number;
  firstPracticedAt: Date;
  lastPracticedAt: Date;
}

@injectable()
export class StudyQuizResultRepository {
  private collection!: Collection<IStudyQuizResult>;
  private initialized = false;

  constructor(@inject(GLOBAL_TYPES.Database) private db: MongoDatabase) {}

  private async init() {
    if (this.initialized) return;
    this.collection =
      await this.db.getCollection<IStudyQuizResult>('studyQuizResults');
    this.initialized = true;
    try {
      await this.collection.createIndex(
        {userId: 1, courseVersionId: 1, quizId: 1},
        {unique: true, name: 'study_quiz_result_unique'},
      );
    } catch (error) {
      // Same reasoning as StudyViewRepository: never take the service down.
      console.error('StudyQuizResultRepository: index creation failed', error);
    }
  }

  /** Adds one graded practice submission to the student's study result. */
  async recordSubmission(r: {
    userId: string;
    courseId: string;
    courseVersionId: string;
    quizId: string;
    score: number;
    maxScore: number;
    at?: Date;
  }): Promise<void> {
    await this.init();
    const at = r.at ?? new Date();
    const key = {
      userId: new ObjectId(r.userId),
      courseVersionId: new ObjectId(r.courseVersionId),
      quizId: new ObjectId(r.quizId),
    };
    const update = {
      $inc: {submissions: 1},
      $max: {bestScore: r.score},
      $set: {
        latestScore: r.score,
        maxScore: r.maxScore,
        lastPracticedAt: at,
        courseId: new ObjectId(r.courseId),
      },
      $setOnInsert: {firstPracticedAt: at},
    };
    try {
      await this.collection.updateOne(key, update, {upsert: true});
    } catch (error: any) {
      // Two concurrent first submissions: the loser's upsert hits the unique
      // index after the winner inserted; applying it again updates that doc.
      if (error?.code !== 11000) throw error;
      await this.collection.updateOne(key, update, {upsert: true});
    }
  }

  /** The study results of these users in a course version. */
  async findForUsers(
    courseVersionId: string,
    userIds: string[],
  ): Promise<IStudyQuizResult[]> {
    await this.init();
    if (userIds.length === 0) return [];
    return this.collection
      .find({
        courseVersionId: new ObjectId(courseVersionId),
        userId: {$in: userIds.map(id => new ObjectId(id))},
      })
      .toArray();
  }
}

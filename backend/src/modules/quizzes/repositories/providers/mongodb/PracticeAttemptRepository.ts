import {injectable, inject} from 'inversify';
import {Collection, ObjectId} from 'mongodb';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import type {
  IGradingResult,
  IQuestionDetails,
} from '#quizzes/interfaces/grading.js';

/** How long a practice attempt can be submitted, and kept, after it starts. */
export const PRACTICE_ATTEMPT_TTL_SECONDS = 24 * 60 * 60;

/**
 * A study-mode practice attempt (spec backend/practice-quizzes). It holds the
 * drawn question ids and parameter maps so the submit can be graded, and
 * expires 24 h after it starts. Kept apart from quiz_attempts: no strict code
 * path reads it.
 */
export interface IPracticeAttempt {
  _id?: ObjectId;
  userId: ObjectId;
  courseId: ObjectId;
  courseVersionId: ObjectId;
  quizId: ObjectId;
  questionDetails: IQuestionDetails[];
  createdAt: Date;
  submittedAt?: Date;
  /** What the submit returned, kept so a repeat submit returns the same. */
  result?: Partial<IGradingResult>;
}

@injectable()
export class PracticeAttemptRepository {
  private collection!: Collection<IPracticeAttempt>;
  private initialized = false;

  constructor(@inject(GLOBAL_TYPES.Database) private db: MongoDatabase) {}

  private async init() {
    if (this.initialized) return;
    this.collection =
      await this.db.getCollection<IPracticeAttempt>('practiceAttempts');
    this.initialized = true;
    try {
      await this.collection.createIndex(
        {createdAt: 1},
        {
          expireAfterSeconds: PRACTICE_ATTEMPT_TTL_SECONDS,
          name: 'practice_attempt_ttl',
        },
      );
      await this.collection.createIndex(
        {userId: 1, quizId: 1},
        {name: 'practice_attempt_user_quiz'},
      );
    } catch (error) {
      console.error('PracticeAttemptRepository: index creation failed', error);
    }
  }

  async create(attempt: Omit<IPracticeAttempt, '_id'>): Promise<string> {
    await this.init();
    const {insertedId} = await this.collection.insertOne(attempt);
    return insertedId.toString();
  }

  async findById(practiceId: string): Promise<IPracticeAttempt | null> {
    await this.init();
    if (!ObjectId.isValid(practiceId)) return null;
    return this.collection.findOne({_id: new ObjectId(practiceId)});
  }

  /**
   * Stores the submit's result, once: true only for the call that set it, so
   * concurrent submits of one attempt store one result.
   */
  async markSubmitted(
    practiceId: string,
    result: Partial<IGradingResult>,
    submittedAt = new Date(),
  ): Promise<boolean> {
    await this.init();
    const {modifiedCount} = await this.collection.updateOne(
      {_id: new ObjectId(practiceId), submittedAt: {$exists: false}},
      {$set: {submittedAt, result}},
    );
    return modifiedCount === 1;
  }
}

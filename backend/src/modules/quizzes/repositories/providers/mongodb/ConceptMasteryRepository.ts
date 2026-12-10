import {IUserConceptMastery} from '#shared/interfaces/quiz.js';
import {MongoDatabase} from '#shared/database/providers/mongo/MongoDatabase.js';
import {injectable, inject} from 'inversify';
import {Collection, ObjectId} from 'mongodb';
import {GLOBAL_TYPES} from '#root/types.js';

@injectable()
class ConceptMasteryRepository {
  private collection: Collection<IUserConceptMastery>;
  private initialized = false;

  constructor(
    @inject(GLOBAL_TYPES.Database)
    private db: MongoDatabase,
  ) {}

  private async init() {
    if (this.initialized) return;

    this.collection = await this.db.getCollection<IUserConceptMastery>(
      'user_concept_mastery',
    );

    await this.collection.createIndex(
      {userId: 1, courseId: 1, courseVersionId: 1, concept: 1},
      {unique: true, background: true},
    );

    this.initialized = true;
  }

  async upsertMastery(
    userId: string | ObjectId,
    courseId: string | ObjectId,
    courseVersionId: string | ObjectId,
    concept: string,
    attemptedCount: number,
    correctCount: number,
  ): Promise<void> {
    await this.init();

    const uId = new ObjectId(userId.toString());
    const cId = new ObjectId(courseId.toString());
    const cvId = new ObjectId(courseVersionId.toString());

    const existing = await this.collection.findOne({
      userId: uId,
      courseId: cId,
      courseVersionId: cvId,
      concept,
    });

    const newAttempted = (existing?.totalAttempted ?? 0) + attemptedCount;
    const newCorrect = (existing?.totalCorrect ?? 0) + correctCount;
    const accuracy = newAttempted > 0 ? Math.round((newCorrect / newAttempted) * 100) : 0;

    await this.collection.updateOne(
      {
        userId: uId,
        courseId: cId,
        courseVersionId: cvId,
        concept,
      },
      {
        $set: {
          totalAttempted: newAttempted,
          totalCorrect: newCorrect,
          accuracyPercentage: accuracy,
          lastAssessedAt: new Date(),
          updatedAt: new Date(),
        },
      },
      {upsert: true},
    );
  }

  async getStudentConceptMastery(
    userId: string | ObjectId,
    courseId: string | ObjectId,
    courseVersionId: string | ObjectId,
  ): Promise<IUserConceptMastery[]> {
    await this.init();

    const uId = new ObjectId(userId.toString());
    const cId = new ObjectId(courseId.toString());
    const cvId = new ObjectId(courseVersionId.toString());

    return await this.collection
      .find({
        userId: uId,
        courseId: cId,
        courseVersionId: cvId,
      })
      .sort({accuracyPercentage: 1})
      .toArray();
  }
}

export {ConceptMasteryRepository};

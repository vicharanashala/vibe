import {describe, expect, it, vi} from 'vitest';
import {plainToInstance} from 'class-transformer';
import {validate} from 'class-validator';
import {LearningGapAnalyzerService} from '../services/LearningGapAnalyzerService.js';
import {QuestionService} from '../services/QuestionService.js';
import {Question} from '../classes/validators/QuestionValidator.js';
import {ConceptMasteryRepository} from '../repositories/providers/mongodb/ConceptMasteryRepository.js';
import {normalizeConcepts} from '../utils/functions/normalizeConcepts.js';

describe('Learning gap fixes', () => {
  it('normalizes and de-duplicates concept tags', () => {
    expect(normalizeConcepts([' Binary search ', '', 'binary search', 'Recursion', '  ']))
      .toEqual(['Binary search', 'Recursion']);
  });

  it('uses atomic increments when updating concept mastery totals', async () => {
    const updateOne = vi.fn().mockResolvedValue({acknowledged: true});
    const collection = {
      createIndex: vi.fn().mockResolvedValue('index'),
      updateOne,
    };
    const database = {
      getCollection: vi.fn().mockResolvedValue(collection),
    };
    const repository = new ConceptMasteryRepository(database as any);

    await repository.upsertMastery(
      '507f1f77bcf86cd799439011',
      '507f1f77bcf86cd799439012',
      '507f1f77bcf86cd799439013',
      'Binary search',
      2,
      1,
    );

    expect(updateOne).toHaveBeenCalledWith(
      expect.objectContaining({concept: 'Binary search'}),
      expect.arrayContaining([
        expect.objectContaining({
          $set: expect.objectContaining({
            totalAttempted: expect.objectContaining({
              $add: expect.arrayContaining([2]),
            }),
            totalCorrect: expect.objectContaining({
              $add: expect.arrayContaining([1]),
            }),
          }),
        }),
      ]),
      {upsert: true},
    );
  });

  it('allows a question to save with no concepts', async () => {
    const question = plainToInstance(Question, {
      text: 'What is binary search?',
      type: 'DESCRIPTIVE',
      isParameterized: false,
      concepts: [],
      parameters: [],
    });

    const errors = await validate(question);
    expect(errors.filter(error => error.property === 'concepts')).toHaveLength(0);
  });

  it('preserves existing concepts when editing omits them', async () => {
    const session = {
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      endSession: vi.fn(),
      inTransaction: vi.fn().mockReturnValue(false),
      abortTransaction: vi.fn(),
    };
    const client = {startSession: vi.fn().mockReturnValue(session)};
    const database = {getClient: vi.fn().mockResolvedValue(client)};
    const update = vi.fn().mockImplementation((_id, updateData) =>
      Promise.resolve({_id: {toString: () => '507f1f77bcf86cd799439012'}, ...updateData}),
    );
    const questionRepository = {
      getById: vi.fn().mockResolvedValue({
        _id: {_id: '507f1f77bcf86cd799439012'},
        type: 'DESCRIPTIVE',
        concepts: ['Binary search', 'Recursion'],
      }),
      update,
    };
    const service = new QuestionService(
      questionRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      database as any,
    );

    await service.update('507f1f77bcf86cd799439012', {
      text: 'Updated question',
      type: 'DESCRIPTIVE',
      isParameterized: false,
    } as any);

    expect(update).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439012',
      expect.objectContaining({
        concepts: ['Binary search', 'Recursion'],
      }),
      session,
    );
  });

  it('uses submission-time concepts instead of edited question concepts', async () => {
    const upsertMastery = vi.fn();
    const attemptRepo = {
      getById: vi.fn().mockResolvedValue({
        userId: '507f1f77bcf86cd799439011',
      }),
    };
    const questionRepo = {
      getById: vi.fn().mockResolvedValue({
        concepts: ['Edited concept'],
        points: 10,
      }),
    };
    const submissionRepo = {
      get: vi.fn().mockResolvedValue({
        _id: '507f1f77bcf86cd799439017',
        gradingResult: {
          overallFeedback: [
            {
              questionId: '507f1f77bcf86cd799439012',
              concepts: ['Submission concept'],
              points: 10,
              status: 'CORRECT',
              score: 10,
            },
          ],
        },
      }),
      claimConceptMastery: vi.fn().mockResolvedValue(true),
      completeConceptMastery: vi.fn().mockResolvedValue(undefined),
      resetConceptMasteryClaim: vi.fn().mockResolvedValue(undefined),
    };

    const service = new LearningGapAnalyzerService(
      attemptRepo as any,
      questionRepo as any,
      submissionRepo as any,
      {upsertMastery} as any,
      {} as any,
    );

    await service.processQuizAttempt(
      '507f1f77bcf86cd799439013',
      '507f1f77bcf86cd799439014',
      '507f1f77bcf86cd799439015',
      '507f1f77bcf86cd799439016',
    );

    expect(upsertMastery).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439011',
      '507f1f77bcf86cd799439015',
      '507f1f77bcf86cd799439016',
      'Submission concept',
      1,
      1,
    );
  });

  it('stores partial score proportionally for concept mastery', async () => {
    const upsertMastery = vi.fn();
    const attemptRepo = {
      getById: vi.fn().mockResolvedValue({
        userId: '507f1f77bcf86cd799439011',
      }),
    };
    const questionRepo = {
      getById: vi.fn().mockResolvedValue({
        concepts: ['Binary search'],
        points: 10,
      }),
    };
    const submissionRepo = {
      get: vi.fn().mockResolvedValue({
        _id: '507f1f77bcf86cd799439017',
        gradingResult: {
          overallFeedback: [
            {
              questionId: '507f1f77bcf86cd799439012',
              status: 'PARTIAL',
              score: 5,
            },
          ],
        },
      }),
      claimConceptMastery: vi.fn().mockResolvedValue(true),
      completeConceptMastery: vi.fn().mockResolvedValue(undefined),
      resetConceptMasteryClaim: vi.fn().mockResolvedValue(undefined),
    };
    const masteryRepo = {upsertMastery};

    const service = new LearningGapAnalyzerService(
      attemptRepo as any,
      questionRepo as any,
      submissionRepo as any,
      masteryRepo as any,
      {} as any,
    );

    await service.processQuizAttempt(
      '507f1f77bcf86cd799439013',
      '507f1f77bcf86cd799439014',
      '507f1f77bcf86cd799439015',
      '507f1f77bcf86cd799439016',
    );

    expect(upsertMastery).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439011',
      '507f1f77bcf86cd799439015',
      '507f1f77bcf86cd799439016',
      'Binary search',
      1,
      0.5,
    );
  });
});

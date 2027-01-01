import {describe, expect, it, vi} from 'vitest';
import {plainToInstance} from 'class-transformer';
import {validate} from 'class-validator';
import {LearningGapAnalyzerService} from '../services/LearningGapAnalyzerService.js';
import {QuestionService} from '../services/QuestionService.js';
import {Question} from '../classes/validators/QuestionValidator.js';

describe('Learning gap fixes', () => {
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

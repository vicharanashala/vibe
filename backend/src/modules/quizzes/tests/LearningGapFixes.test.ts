import {describe, expect, it, vi} from 'vitest';
import {LearningGapAnalyzerService} from '../services/LearningGapAnalyzerService.js';

describe('Learning gap fixes', () => {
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

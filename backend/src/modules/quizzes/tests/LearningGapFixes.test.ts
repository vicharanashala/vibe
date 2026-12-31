import {describe, expect, it, vi} from 'vitest';
import {SMLQuestionGrader} from '../question-processing/graders/SMLQuestionGrader.js';
import {SMLQuestion} from '../classes/transformers/Question.js';
import {LearningGapAnalyzerService} from '../services/LearningGapAnalyzerService.js';

describe('Learning gap fixes', () => {
  it('awards proportional partial credit and does not reward extra selections', async () => {
    const question = {
      _id: 'question-1',
      points: 10,
      correctLotItems: [
        {_id: 'a', text: 'A', explaination: ''},
        {_id: 'b', text: 'B', explaination: ''},
      ],
    } as SMLQuestion;

    const quiz = {
      details: {allowPartialGrading: true},
    } as any;

    const grader = new SMLQuestionGrader(question);
    const partial = await grader.grade(
      {lotItemIds: ['a']},
      quiz,
    );

    expect(partial.status).toBe('PARTIAL');
    expect(partial.score).toBe(5);

    const incorrect = await grader.grade(
      {lotItemIds: ['a', 'c']},
      quiz,
    );

    expect(incorrect.status).toBe('INCORRECT');
    expect(incorrect.score).toBe(0);

    const mixed = await grader.grade(
      {lotItemIds: ['a', 'b', 'c']},
      quiz,
    );

    expect(mixed.status).toBe('PARTIAL');
    expect(mixed.score).toBe(5);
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

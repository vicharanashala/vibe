import {describe, it, expect} from 'vitest';
import {
  fisherYatesShuffle,
  sanitizeGetAttemptResponse,
  sanitizeStartAttemptResponse,
} from '../utils/functions/sanitizeAttemptForStudent.js';

describe('sanitizeAttemptForStudent', () => {
  it('strips explanations, correct flags, and answer keys from start-attempt render views', () => {
    const rawAttempt: any = {
      attemptId: 'att-1',
      questionRenderViews: [
        {
          _id: 'q1',
          type: 'SELECT_ONE_IN_LOT',
          text: 'What is 2 + 2?',
          solutionText: '4',
          correctOptionIndex: 0,
          lotItems: [
            {
              _id: 'opt-1',
              text: '4',
              explaination: 'Correct!',
              isCorrect: true,
            },
            {_id: 'opt-2', text: '5', explanation: 'Wrong', isCorrect: false},
          ],
        },
      ],
    };

    const sanitized: any = sanitizeStartAttemptResponse(rawAttempt);
    const q = sanitized.questionRenderViews[0];

    expect(q.solutionText).toBeUndefined();
    expect(q.correctOptionIndex).toBeUndefined();
    expect(q.lotItems[0].explaination).toBeUndefined();
    expect(q.lotItems[0].isCorrect).toBeUndefined();
    expect(q.lotItems[1].explanation).toBeUndefined();
    expect(q.lotItems[1].isCorrect).toBeUndefined();
    expect(q.lotItems[0].text).toBe('4');
  });

  it('strips peerCorrectLotItemId from getAttempt questionDetails', () => {
    const rawAttempt: any = {
      _id: 'att-2',
      quizId: 'quiz-1',
      userId: 'user-1',
      questionDetails: [
        {
          questionId: 'pq-1',
          parameterMap: {},
          peerCorrectLotItemId: 'secret-option-id',
        },
      ],
    };

    const sanitized: any = sanitizeGetAttemptResponse(rawAttempt);
    expect(sanitized.questionDetails[0].peerCorrectLotItemId).toBeUndefined();
    expect(sanitized.questionDetails[0].questionId).toBe('pq-1');
    expect(JSON.stringify(sanitized)).not.toContain('secret-option-id');
  });

  it('fisherYatesShuffle preserves elements without mutating input', () => {
    const input = [1, 2, 3, 4, 5];
    const shuffled = fisherYatesShuffle(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
    expect([...shuffled].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });
});

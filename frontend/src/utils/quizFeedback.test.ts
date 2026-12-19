import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  findQuestionFeedback,
  getIncorrectExplanation,
  getInitialOpenQuestionIds,
  normalizeFeedbackQuestionId,
} from './quizFeedback';
import { QuizIncorrectExplanation } from '@/components/QuizIncorrectExplanation';

describe('quizFeedback helpers', () => {
  it('returns static explanation only after submission for INCORRECT answers when enabled', () => {
    const incorrectWithExpl = {
      status: 'INCORRECT' as const,
      explanation_text: '  Force equals mass times acceleration (F = ma).  ',
    };

    expect(getIncorrectExplanation(incorrectWithExpl, true, true)).toBe(
      'Force equals mass times acceleration (F = ma).',
    );
    expect(getIncorrectExplanation(incorrectWithExpl, true, false)).toBeUndefined();
    expect(getIncorrectExplanation(incorrectWithExpl, false, true)).toBeUndefined();
    expect(
      getIncorrectExplanation(
        { status: 'CORRECT', explanation_text: 'Should stay hidden' },
        true,
        true,
      ),
    ).toBeUndefined();
    expect(
      getIncorrectExplanation(
        { status: 'PARTIAL', explanation_text: 'Should stay hidden' },
        true,
        true,
      ),
    ).toBeUndefined();
    expect(
      getIncorrectExplanation(
        { status: 'INCORRECT', explanation_text: '   ' },
        true,
        true,
      ),
    ).toBeUndefined();
    expect(
      getIncorrectExplanation({ status: 'INCORRECT' }, true, true),
    ).toBeUndefined();
  });

  it('normalizes string and BSON buffer questionIds when matching feedback', () => {
    const bufId = {
      buffer: {
        type: 'Buffer',
        data: [106, 198, 127, 180, 78, 199, 239, 23, 34, 138, 116, 49],
      },
    };
    const hex = normalizeFeedbackQuestionId(bufId);
    expect(hex).toBe('6ac67fb44ec7ef17228a7431');

    const feedbackList = [
      {
        questionId: bufId,
        status: 'INCORRECT' as const,
        explanation_text: 'Check boundary conditions.',
      },
      {
        questionId: 'q-2',
        status: 'CORRECT' as const,
      },
    ];

    expect(findQuestionFeedback(feedbackList, hex)?.explanation_text).toBe(
      'Check boundary conditions.',
    );
    expect(findQuestionFeedback(feedbackList, 'q-2')?.status).toBe('CORRECT');
    expect(findQuestionFeedback(feedbackList, 'missing')).toBeUndefined();
  });

  it('auto-expands only incorrect questions with explanations when explanation visibility is enabled', () => {
    const feedback = [
      { questionId: 'q1', status: 'CORRECT' as const },
      {
        questionId: 'q2',
        status: 'INCORRECT' as const,
        explanation_text: 'Remember index starts at 0.',
      },
      { questionId: 'q3', status: 'INCORRECT' as const },
    ];

    expect(getInitialOpenQuestionIds(['q1', 'q2', 'q3'], feedback, true)).toEqual({
      q2: true,
    });
    expect(getInitialOpenQuestionIds(['q1', 'q2', 'q3'], feedback, false)).toEqual({});
  });
});

describe('QuizIncorrectExplanation rendering', () => {
  it('renders static explanatory text with accessible markup and omits blank explanations', () => {
    const html = renderToStaticMarkup(
      createElement(QuizIncorrectExplanation, {
        explanation: 'Water boils at 100 degrees Celsius at 1 atm.',
      }),
    );
    expect(html).toContain('Explanation');
    expect(html).toContain('Water boils at 100 degrees Celsius at 1 atm.');
    expect(html).toContain('aria-label="Incorrect answer explanation"');

    const emptyHtml = renderToStaticMarkup(
      createElement(QuizIncorrectExplanation, { explanation: '   ' }),
    );
    expect(emptyHtml).toBe('');
  });
});

import React from 'react';
import { Lightbulb } from 'lucide-react';
import MathRenderer from './math-renderer';
import { preprocessMathContent } from '@/utils/utils';

interface QuizIncorrectExplanationProps {
  explanation: string;
}

/**
 * Displays static explanatory feedback for an incorrect quiz answer after submission.
 */
export const QuizIncorrectExplanation: React.FC<QuizIncorrectExplanationProps> = ({
  explanation,
}) => {
  const trimmed = explanation.trim();
  if (!trimmed) return null;

  return (
    <div
      role="note"
      aria-label="Incorrect answer explanation"
      className="mt-3 rounded-lg border border-amber-200 bg-amber-50/80 p-3 dark:border-amber-800/70 dark:bg-amber-950/30"
    >
      <div className="flex items-start gap-2.5">
        <Lightbulb
          className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-1 text-sm text-amber-900 dark:text-amber-200">
          <p className="font-semibold">Explanation</p>
          <div className="whitespace-pre-wrap break-words leading-relaxed">
            <MathRenderer>{preprocessMathContent(trimmed)}</MathRenderer>
          </div>
        </div>
      </div>
    </div>
  );
};

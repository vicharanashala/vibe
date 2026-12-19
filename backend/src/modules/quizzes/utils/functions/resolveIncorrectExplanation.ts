import {ILotItem} from '#shared/interfaces/quiz.js';

const PLACEHOLDER_EXPLANATIONS = new Set([
  'nil',
  'no explanation provided',
  'no explanation provided.',
]);

/**
 * Trims an explanation string and ignores legacy placeholder values saved by
 * older authoring forms and CSV importers.
 */
export function normalizeExplanationText(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (PLACEHOLDER_EXPLANATIONS.has(trimmed.toLowerCase())) return undefined;
  return trimmed;
}

/**
 * Resolves static explanatory feedback for an incorrect answer.
 * Prefers question-level `explanation_text`, falling back to non-placeholder
 * per-option `explaination` on legacy lot-based questions.
 */
export function resolveIncorrectExplanation(
  question: {explanation_text?: string},
  fallbackLotItems?: Array<ILotItem | undefined>,
): string | undefined {
  const questionExplanation = normalizeExplanationText(
    question.explanation_text,
  );
  if (questionExplanation) {
    return questionExplanation;
  }

  if (!fallbackLotItems?.length) {
    return undefined;
  }

  const itemExplanations: string[] = [];
  const seen = new Set<string>();
  for (const item of fallbackLotItems) {
    const normalized = normalizeExplanationText(item?.explaination);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      itemExplanations.push(normalized);
    }
  }

  return itemExplanations.length > 0 ? itemExplanations.join('\n') : undefined;
}

import { CheckCircle2Icon, ClockIcon, XCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { RichText } from '@/components/rich-content';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import { ErrorText } from '../studio-ui';
import {
  markedTotals,
  useMarkAttempt,
  useQuestionsById,
  useWrittenAnswers,
  type DraftQuestion,
  type QuizAttemptResult,
  type WrittenMark,
} from './lesson-api';

type Result = 'PASSED' | 'FAILED';
type AttemptQuestion = QuizAttemptResult['questions'][number];

/** As the backend grades: a question without points counts as one. */
const pointsOf = (q: DraftQuestion | undefined) =>
  q && q.points > 0 ? q.points : 1;

/**
 * One attempt, question by question. Written answers show what the student
 * wrote with a score and feedback to fill in, and the attempt's result is set
 * underneath once they all have a score.
 */
export function AttemptAnswers({
  quizId,
  attempt,
  questions,
  passThreshold,
  onMarked,
}: {
  quizId: string;
  attempt: QuizAttemptResult;
  questions: DraftQuestion[];
  passThreshold: number;
  onMarked: () => void;
}) {
  const inQuiz = new Map(
    questions.filter((q) => q.id).map((q, i) => [q.id!, { q, n: i + 1 }]),
  );
  // Only written answers are ever PENDING.
  const others = useQuestionsById(
    attempt.questions
      .filter((r) => r.status === 'PENDING' && !inQuiz.has(r.questionId))
      .map((r) => r.questionId),
  );
  const questionOf = (id: string) =>
    inQuiz.get(id)?.q ?? others.questions.find((q) => q.id === id);
  const isWritten = (r: AttemptQuestion) =>
    r.status === 'PENDING' || questionOf(r.questionId)?.type === 'DESCRIPTIVE';

  const written = attempt.questions.filter(isWritten);
  const answers = useWrittenAnswers(
    quizId,
    attempt.attemptId,
    written.length > 0,
  );
  const save = useMarkAttempt(quizId);

  // What's been typed, by question id; anything untouched shows the saved mark.
  const [edits, setEdits] = useState<
    Record<string, { score?: string; feedback?: string }>
  >({});
  const edit = (id: string, change: { score?: string; feedback?: string }) =>
    setEdits((e) => ({ ...e, [id]: { ...e[id], ...change } }));
  const draftOf = (r: AttemptQuestion) => {
    const marked = r.status !== 'PENDING';
    const e = edits[r.questionId];
    return {
      score: e?.score ?? (marked ? String(r.score) : ''),
      feedback: e?.feedback ?? (marked ? (r.feedback ?? '') : ''),
    };
  };

  const marks = new Map<string, WrittenMark>();
  for (const r of written) {
    const { score, feedback } = draftOf(r);
    const points = pointsOf(questionOf(r.questionId));
    const value = Number(score);
    if (score.trim() && value >= 0 && value <= points)
      marks.set(r.questionId, { score: value, points, feedback });
  }
  const allMarked = marks.size === written.length;
  const totals = markedTotals(attempt, marks);
  const ratio = totals.maxScore ? totals.score / totals.maxScore : 0;

  // The pass mark suggests the result until the teacher picks one. An attempt
  // that was already reviewed keeps its result unless they change it.
  const [picked, setPicked] = useState<Result | null>(
    attempt.pendingReview || attempt.status === 'PENDING'
      ? null
      : (attempt.status as Result),
  );
  const result =
    picked ??
    (allMarked ? (ratio >= passThreshold ? 'PASSED' : 'FAILED') : null);

  const submit = () => {
    if (!allMarked || !result) return;
    save.mutate(
      { attempt, marks, result },
      {
        onSuccess: () => {
          toast.success('Marks saved.');
          onMarked();
        },
      },
    );
  };

  return (
    <form
      className="grid gap-3 px-4 pb-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ol className="grid gap-3">
        {[...attempt.questions]
          // Quiz order, not the order this student happened to see them in.
          .sort(
            (x, y) =>
              (inQuiz.get(x.questionId)?.n ?? 99) -
              (inQuiz.get(y.questionId)?.n ?? 99),
          )
          .map((r, i) => {
            const question = questionOf(r.questionId);
            return (
              <li key={`${r.questionId}-${i}`}>
                <Card className="gap-2 px-4 py-3">
                  <div className="flex items-start justify-between gap-3 text-sm">
                    <span className="flex min-w-0 gap-1.5">
                      <span className="text-muted-foreground tabular-nums">
                        {inQuiz.get(r.questionId)?.n ?? i + 1}.
                      </span>
                      {question ? (
                        <RichText text={question.text} inline />
                      ) : (
                        <span className="text-muted-foreground">
                          A question no longer in this quiz
                        </span>
                      )}
                    </span>
                    {r.status !== 'PENDING' && (
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {r.score} pts
                      </span>
                    )}
                  </div>
                  <AnswerStatus status={r.status} />
                  {isWritten(r) ? (
                    <WrittenAnswer
                      id={r.questionId}
                      answer={answers.data?.get(r.questionId)}
                      loading={answers.isPending || others.isPending}
                      failed={answers.isError}
                      modelAnswer={question?.solutionText}
                      points={pointsOf(question)}
                      draft={draftOf(r)}
                      valid={marks.has(r.questionId)}
                      onChange={(change) => edit(r.questionId, change)}
                    />
                  ) : (
                    r.feedback && (
                      <p className="text-sm text-muted-foreground">
                        {r.feedback}
                      </p>
                    )
                  )}
                </Card>
              </li>
            );
          })}
      </ol>

      {answers.isError && <ErrorText error={answers.error} />}

      {answers.data && !others.isPending && (
        <Card className="gap-3 px-4 py-4">
          <div>
            <p className="font-medium" id="attempt-result">
              Result
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {allMarked
                ? `${totals.score} of ${totals.maxScore} points (${Math.round(ratio * 100)}%). The pass mark is ${Math.round(passThreshold * 100)}%.`
                : 'Give every written answer a score first.'}
            </p>
          </div>
          <RadioGroup
            aria-labelledby="attempt-result"
            className="flex gap-6"
            value={result}
            onValueChange={(v) => setPicked(v as Result)}
          >
            {(['PASSED', 'FAILED'] as const).map((r) => (
              <label key={r} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={r} />
                {r === 'PASSED' ? 'Passed' : 'Failed'}
              </label>
            ))}
          </RadioGroup>
          <p className="text-sm text-muted-foreground">
            {attempt.status === 'PENDING'
              ? 'The student is waiting on this quiz. Passed moves them on; failed sends them back to the video before it.'
              : 'This changes the result only, not where the student is in the course.'}
          </p>
          {save.isError && <ErrorText error={save.error} />}
          <Button
            type="submit"
            className="justify-self-start"
            disabled={!allMarked || !result || save.isPending}
          >
            {save.isPending && <Spinner />}
            Save marks
          </Button>
        </Card>
      )}
    </form>
  );
}

/** Icon + label (never colour alone). */
function AnswerStatus({ status }: { status: string }) {
  if (status === 'PENDING')
    return (
      <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
        <ClockIcon className="size-4" aria-hidden /> Waiting for review
      </p>
    );
  const correct = status === 'CORRECT';
  const partial = status === 'PARTIAL' || status === 'PARTIALLY_CORRECT';
  return (
    <p
      className={cn(
        'flex items-center gap-1.5 text-sm font-medium',
        correct
          ? 'text-emerald-700 dark:text-emerald-400'
          : partial
            ? 'text-amber-700 dark:text-amber-400'
            : 'text-destructive',
      )}
    >
      {correct ? (
        <CheckCircle2Icon className="size-4" aria-hidden />
      ) : (
        <XCircleIcon className="size-4" aria-hidden />
      )}
      {correct ? 'Correct' : partial ? 'Partly correct' : 'Incorrect'}
    </p>
  );
}

/** What the student wrote, with the score and feedback to give it. */
function WrittenAnswer({
  id,
  answer,
  loading,
  failed,
  modelAnswer,
  points,
  draft,
  valid,
  onChange,
}: {
  id: string;
  answer: string | undefined;
  loading: boolean;
  failed: boolean;
  modelAnswer: string | undefined;
  points: number;
  draft: { score: string; feedback: string };
  valid: boolean;
  onChange: (change: { score?: string; feedback?: string }) => void;
}) {
  // The sheet shows why under the list; without the answer there's nothing to mark.
  if (failed) return null;
  if (loading) return <Skeleton className="h-24" />;
  const invalid = draft.score.trim() !== '' && !valid;
  return (
    <div className="grid gap-3">
      <div>
        <p className="text-xs font-medium text-muted-foreground">
          Student’s answer
        </p>
        {/* Plain text: shown exactly as the student typed it. */}
        {answer?.trim() ? (
          <p className="mt-1 rounded-md bg-muted/50 px-3 py-2 text-sm break-words whitespace-pre-wrap">
            {answer}
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing was written.
          </p>
        )}
      </div>
      {modelAnswer?.trim() && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Model answer
          </p>
          <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted-foreground">
            {modelAnswer}
          </p>
        </div>
      )}
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={`${id}-score`}>Score</FieldLabel>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-score`}
            type="number"
            inputMode="decimal"
            min={0}
            max={points}
            step="any"
            className="w-24"
            value={draft.score}
            aria-invalid={invalid || undefined}
            aria-describedby={`${id}-points`}
            onChange={(e) => onChange({ score: e.target.value })}
          />
          <FieldDescription id={`${id}-points`} className="tabular-nums">
            out of {points}
          </FieldDescription>
        </div>
        {invalid && <FieldError>Enter a score from 0 to {points}.</FieldError>}
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-feedback`}>Feedback (optional)</FieldLabel>
        <Textarea
          id={`${id}-feedback`}
          rows={2}
          value={draft.feedback}
          onChange={(e) => onChange({ feedback: e.target.value })}
        />
      </Field>
    </div>
  );
}

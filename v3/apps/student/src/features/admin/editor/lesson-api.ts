import {
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { unwrap } from '@vibe/api';

import { courseKeys } from '@/features/courses/queries';
import { toId } from '@/features/learn/quiz-api';
import { api } from '@/lib/api';

/**
 * Studio lesson editing. Contract notes (backend validators, unchanged):
 *  - Item create:  POST /courses/versions/{v}/modules/{m}/sections/{s}/items with
 *    videoDetails | blogDetails | quizDetails. Update: PUT /courses/{c}/versions/{v}/items/{i}
 *    with `details`, which REPLACES the stored details — so quiz updates must carry
 *    questionBankRefs back or the quiz loses its questions.
 *  - Blog `points` is validated with @IsDecimal, i.e. a string like "2.0".
 *  - Blog `content` is a string: we store sanitized-on-render HTML (the old editor did too).
 */

export type LessonType = 'VIDEO' | 'BLOG' | 'QUIZ' | 'FEEDBACK';

export interface LessonLocation {
  courseId: string;
  versionId: string;
  moduleId: string;
  sectionId: string;
  /** Where a new lesson goes (from "Add above/below"); without it, at the end of the section. */
  position?: { afterItemId: string } | { beforeItemId: string };
}

export interface VideoDetails {
  URL: string;
  startTime: string;
  endTime: string;
  points: number;
  source?: string;
}

export interface BlogDetails {
  content: string;
  points: number;
  estimatedReadTimeInMinutes: number;
}

/** A feedback form: JSON Schema + rjsf uiSchema (see features/feedback/form-schema.ts). */
export interface FeedbackDetails {
  jsonSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
}

export interface QuizDetails {
  passThreshold: number;
  maxAttempts: number;
  quizType: string;
  approximateTimeToComplete: string;
  allowPartialGrading: boolean;
  allowHint: boolean;
  allowSkip: boolean;
  showCorrectAnswersAfterSubmission: boolean;
  showExplanationAfterSubmission: boolean;
  showScoreAfterSubmission: boolean;
  questionVisibility: number;
  releaseTime: string;
  deadline?: string;
  questionBankRefs?: unknown[];
}

export const DEFAULT_QUIZ_DETAILS: QuizDetails = {
  passThreshold: 0.7,
  maxAttempts: -1,
  quizType: 'NO_DEADLINE',
  approximateTimeToComplete: '00:10:00',
  allowPartialGrading: true,
  allowHint: true,
  allowSkip: false,
  showCorrectAnswersAfterSubmission: true,
  showExplanationAfterSubmission: true,
  showScoreAfterSubmission: true,
  questionVisibility: 1,
  releaseTime: new Date(0).toISOString(),
};

/**
 * The item GET returns each bank's id as a serialised ObjectId
 * (`{ buffer: { data: [...] } }`). Sent back like that, the backend stores the
 * object as is, and every later read of the quiz (Studio's bank list, a
 * student starting an attempt) fails with a BSONError. Send the hex string,
 * as the old editor does.
 */
export const quizWire = (d: QuizDetails): QuizDetails =>
  d.questionBankRefs
    ? {
        ...d,
        questionBankRefs: d.questionBankRefs.map((ref) =>
          ref && typeof ref === 'object' && 'bankId' in ref
            ? { ...ref, bankId: toId((ref as { bankId: never }).bankId) }
            : ref,
        ),
      }
    : d;

const blogWire = (d: BlogDetails) => ({
  content: d.content,
  points: Number(d.points || 0).toFixed(1),
  estimatedReadTimeInMinutes: Math.max(
    1,
    Math.round(d.estimatedReadTimeInMinutes || 1),
  ),
});

export interface LessonDraft {
  name: string;
  description: string;
}

export interface LessonItem {
  _id: string;
  name: string;
  description: string;
  type: string;
  details: any;
}

/** Shared by useLesson and the outline's hover prefetch. */
export function lessonQueryOptions(loc: LessonLocation, itemId?: string) {
  return queryOptions({
    queryKey: ['studio', 'lesson', itemId],
    enabled: !!itemId,
    queryFn: async () => {
      const raw = unwrap(
        await api.GET(
          '/api/courses/{courseId}/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/item/{itemId}',
          {
            params: { path: { ...loc, itemId: itemId! } },
          },
        ),
      ) as unknown as { item: LessonItem };
      return { ...raw.item, _id: toId(raw.item._id as never) || raw.item._id };
    },
  });
}

export function useLesson(loc: LessonLocation, itemId?: string) {
  return useQuery(lessonQueryOptions(loc, itemId));
}

function invalidate(
  queryClient: ReturnType<typeof useQueryClient>,
  loc: LessonLocation,
  itemId?: string,
) {
  void queryClient.invalidateQueries({
    queryKey: courseKeys.version(loc.versionId),
  });
  void queryClient.invalidateQueries({
    queryKey: courseKeys.sectionItems(
      loc.versionId,
      loc.moduleId,
      loc.sectionId,
    ),
  });
  if (itemId)
    void queryClient.invalidateQueries({
      queryKey: ['studio', 'lesson', itemId],
    });
}

type SaveInput =
  | (LessonDraft & { type: 'VIDEO'; details: VideoDetails })
  | (LessonDraft & { type: 'BLOG'; details: BlogDetails })
  | (LessonDraft & { type: 'QUIZ'; details: QuizDetails })
  | (LessonDraft & { type: 'FEEDBACK'; details: FeedbackDetails });

/** Creates the lesson when `itemId` is missing, otherwise updates it. Resolves to the item id. */
export function useSaveLesson(loc: LessonLocation, itemId?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SaveInput): Promise<string> => {
      if (!itemId) {
        const typed =
          input.type === 'VIDEO'
            ? {
                videoDetails: {
                  ...input.details,
                  source: input.details.source ?? 'YOUTUBE',
                },
              }
            : input.type === 'BLOG'
              ? { blogDetails: blogWire(input.details) }
              : input.type === 'FEEDBACK'
                ? { feedbackFormDetails: input.details }
                : {
                    quizDetails: (({ questionBankRefs: _refs, ...rest }) =>
                      rest)(input.details),
                  };
        const res = unwrap(
          await api.POST(
            '/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items',
            {
              params: {
                path: {
                  versionId: loc.versionId,
                  moduleId: loc.moduleId,
                  sectionId: loc.sectionId,
                },
              },
              body: {
                name: input.name,
                description: input.description,
                type: input.type,
                ...typed,
                ...loc.position,
              } as any,
            },
          ),
        ) as unknown as { createdItem: { _id: unknown } };
        return toId(res.createdItem._id as never);
      }
      const details =
        input.type === 'BLOG'
          ? blogWire(input.details)
          : input.type === 'QUIZ'
            ? quizWire(input.details)
            : input.details;
      unwrap(
        await api.PUT(
          '/api/courses/{courseId}/versions/{versionId}/items/{itemId}',
          {
            params: {
              path: {
                courseId: loc.courseId,
                versionId: loc.versionId,
                itemId,
              },
            },
            body: {
              name: input.name,
              description: input.description,
              type: input.type,
              details,
            } as any,
          },
        ),
      );
      return itemId;
    },
    onSuccess: (id) => invalidate(queryClient, loc, id),
  });
}

// ---------------------------------------------------------------------------
// Quiz questions
// ---------------------------------------------------------------------------

export type QuestionType =
  | 'SELECT_ONE_IN_LOT'
  | 'SELECT_MANY_IN_LOT'
  | 'ORDER_THE_LOTS'
  | 'NUMERIC_ANSWER_TYPE'
  | 'DESCRIPTIVE';

/** One answer option. `explanation` is shown after submission (backend field: `explaination`). */
export interface DraftOption {
  key: string;
  text: string;
  explanation: string;
  correct: boolean;
}

/** Editor-side question. `id` is set once it exists on the server. */
export interface DraftQuestion {
  key: string;
  id?: string;
  type: QuestionType;
  text: string;
  hint: string;
  points: number;
  timeLimitSeconds: number;
  /** SOL/SML: options with correct flags. OTL: options in the correct order. */
  options: DraftOption[];
  /** NAT */
  lowerLimit: number;
  upperLimit: number;
  decimalPrecision: number;
  /** DES */
  solutionText: string;
  /** Fields we don't edit but must send back (priority, parameters…). */
  passthrough: {
    priority: string;
    isParameterized: boolean;
    parameters: unknown[];
  };
}

let keySeq = 0;
export const newKey = () =>
  `k${Date.now().toString(36)}${(keySeq++).toString(36)}`;

export function blankOption(correct = false): DraftOption {
  return { key: newKey(), text: '', explanation: '', correct };
}

export function blankQuestion(
  type: QuestionType = 'SELECT_ONE_IN_LOT',
): DraftQuestion {
  return {
    key: newKey(),
    type,
    text: '',
    hint: '',
    points: 1,
    timeLimitSeconds: 60,
    options:
      type === 'NUMERIC_ANSWER_TYPE' || type === 'DESCRIPTIVE'
        ? []
        : [
            blankOption(type !== 'ORDER_THE_LOTS'),
            blankOption(),
            blankOption(),
          ],
    lowerLimit: 0,
    upperLimit: 0,
    decimalPrecision: 0,
    solutionText: '',
    passthrough: { priority: 'MEDIUM', isParameterized: false, parameters: [] },
  };
}

/** The backend rejects an empty explanation; a single space means "none". */
const NO_EXPLANATION = ' ';
type LotItem = { text: string; explaination: string };
const toLot = (o: DraftOption): LotItem => ({
  text: o.text,
  explaination: o.explanation.trim() ? o.explanation : NO_EXPLANATION,
});
const fromLot = (
  l: { text: string; explaination?: string },
  correct: boolean,
): DraftOption => ({
  key: newKey(),
  text: l.text ?? '',
  explanation: (l.explaination ?? '').trim(),
  correct,
});

export function toWire(q: DraftQuestion) {
  const question = {
    text: q.text,
    type: q.type,
    isParameterized: q.passthrough.isParameterized,
    parameters: q.passthrough.parameters,
    hint: q.hint,
    timeLimitSeconds: q.timeLimitSeconds,
    points: q.points,
    priority: q.passthrough.priority,
  };
  let solution: Record<string, unknown>;
  switch (q.type) {
    case 'SELECT_ONE_IN_LOT': {
      const correct = q.options.find((o) => o.correct) ?? q.options[0];
      solution = {
        correctLotItem: toLot(correct),
        incorrectLotItems: q.options.filter((o) => o !== correct).map(toLot),
      };
      break;
    }
    case 'SELECT_MANY_IN_LOT':
      solution = {
        correctLotItems: q.options.filter((o) => o.correct).map(toLot),
        incorrectLotItems: q.options.filter((o) => !o.correct).map(toLot),
      };
      break;
    case 'ORDER_THE_LOTS':
      solution = {
        ordering: q.options.map((o, i) => ({
          lotItem: toLot(o),
          order: i + 1,
        })),
      };
      break;
    case 'NUMERIC_ANSWER_TYPE':
      solution = {
        lowerLimit: q.lowerLimit,
        upperLimit: q.upperLimit,
        decimalPrecision: q.decimalPrecision,
      };
      break;
    case 'DESCRIPTIVE':
      solution = { solutionText: q.solutionText };
      break;
  }
  return { question, solution };
}

export function fromWire(raw: any): DraftQuestion {
  const type = raw.type as QuestionType;
  let options: DraftOption[] = [];
  if (type === 'SELECT_ONE_IN_LOT')
    options = [
      fromLot(raw.correctLotItem, true),
      ...(raw.incorrectLotItems ?? []).map((l: LotItem) => fromLot(l, false)),
    ];
  if (type === 'SELECT_MANY_IN_LOT')
    options = [
      ...(raw.correctLotItems ?? []).map((l: LotItem) => fromLot(l, true)),
      ...(raw.incorrectLotItems ?? []).map((l: LotItem) => fromLot(l, false)),
    ];
  if (type === 'ORDER_THE_LOTS')
    options = [...(raw.ordering ?? [])]
      .sort((a: { order: number }, b: { order: number }) => a.order - b.order)
      .map((o: { lotItem: LotItem }) => fromLot(o.lotItem, false));
  return {
    key: newKey(),
    id: toId(raw._id),
    type,
    text: raw.text ?? '',
    hint: raw.hint ?? '',
    points: raw.points ?? 1,
    timeLimitSeconds: raw.timeLimitSeconds ?? 60,
    options,
    lowerLimit: raw.lowerLimit ?? 0,
    upperLimit: raw.upperLimit ?? 0,
    decimalPrecision: raw.decimalPrecision ?? 0,
    solutionText: raw.solutionText ?? '',
    passthrough: {
      priority: raw.priority ?? 'MEDIUM',
      isParameterized: !!raw.isParameterized,
      parameters: raw.parameters ?? [],
    },
  };
}

interface BankRef {
  bankId: string;
  count: number;
  points?: number;
  title?: string;
}

/** Loads a quiz's own bank (the first one attached) and its questions. */
export function quizQuestionsQueryOptions(quizId?: string) {
  return queryOptions({
    queryKey: ['studio', 'quiz-questions', quizId],
    enabled: !!quizId,
    queryFn: async () => {
      const banks =
        (unwrap(
          await api.GET('/api/quizzes/quiz/{quizId}/bank', {
            params: { path: { quizId: quizId! } },
          }),
        ) as unknown as any[]) ?? [];
      const own = banks
        .map(
          (b) =>
            ({
              bankId: toId(b.bankId),
              count: b.count,
              points: b.points,
              title: b.title,
            }) as BankRef,
        )
        .find((b) => b.bankId && b.title !== 'To Be Verified');
      if (!own)
        return {
          bank: null as BankRef | null,
          questions: [] as DraftQuestion[],
        };
      const bank = unwrap(
        await api.GET('/api/quizzes/question-bank/{questionBankId}', {
          params: { path: { questionBankId: own.bankId } },
        }),
      ) as unknown as { questions: unknown[] };
      const questions = await Promise.all(
        (bank.questions ?? []).map(async (qid) => {
          const raw = unwrap(
            await api.GET('/api/quizzes/questions/{questionId}', {
              params: { path: { questionId: toId(qid as never) } },
            }),
          );
          return fromWire(raw);
        }),
      );
      return { bank: own, questions };
    },
  });
}

export function useQuizQuestions(quizId?: string) {
  return useQuery(quizQuestionsQueryOptions(quizId));
}

/**
 * Brings the server in line with the editor: creates the quiz's bank if needed,
 * creates/updates questions, removes deleted ones, and keeps "all questions per
 * attempt" in sync with the question count.
 */
export async function syncQuizQuestions({
  quizId,
  loc,
  quizName,
  bank,
  before,
  after,
  questionsPerAttempt,
}: {
  quizId: string;
  loc: LessonLocation;
  quizName: string;
  bank: BankRef | null;
  before: DraftQuestion[];
  after: DraftQuestion[];
  /** null = every question in every attempt */
  questionsPerAttempt: number | null;
}): Promise<DraftQuestion[]> {
  let bankId = bank?.bankId;
  const defaultPoints = Math.max(1, Number(after[0]?.points) || 1);
  if (!bankId) {
    const created = unwrap(
      await api.POST('/api/quizzes/question-bank/', {
        body: {
          title: `${quizName} — questions`,
          description: `Questions for the quiz “${quizName}”.`,
          courseId: loc.courseId,
          courseVersionId: loc.versionId,
          points: defaultPoints,
        } as any,
      }),
    ) as unknown as { questionBankId: string };
    bankId = toId(created.questionBankId as never);
    unwrap(
      await api.POST('/api/quizzes/quiz/{quizId}/bank', {
        params: { path: { quizId } },
        body: { bankId, count: Math.max(1, after.length), points: defaultPoints } as any,
      }),
    );
  }

  const saved: DraftQuestion[] = [];
  for (const q of after) {
    if (q.id) {
      const prev = before.find((b) => b.id === q.id);
      if (!prev || JSON.stringify(toWire(prev)) !== JSON.stringify(toWire(q))) {
        unwrap(
          await api.PUT('/api/quizzes/questions/{questionId}', {
            params: { path: { questionId: q.id } },
            body: toWire(q) as any,
          }),
        );
      }
      saved.push(q);
    } else {
      const res = unwrap(
        await api.POST('/api/quizzes/questions/', { body: toWire(q) as any }),
      ) as unknown as { questionId: string };
      const id = toId(res.questionId as never);
      unwrap(
        await api.PATCH(
          '/api/quizzes/question-bank/{questionBankId}/questions/{questionId}/add',
          { params: { path: { questionBankId: bankId, questionId: id } } },
        ),
      );
      saved.push({ ...q, id });
    }
  }
  for (const gone of before.filter(
    (b) => b.id && !after.some((a) => a.id === b.id),
  )) {
    unwrap(
      await api.PATCH(
        '/api/quizzes/question-bank/{questionBankId}/questions/{questionId}/remove',
        { params: { path: { questionBankId: bankId, questionId: gone.id! } } },
      ),
    );
  }

  const count = Math.max(
    1,
    questionsPerAttempt === null
      ? after.length
      : Math.min(questionsPerAttempt, after.length),
  );
  if (!bank || bank.count !== count || bank.points !== defaultPoints) {
    unwrap(
      await api.PATCH('/api/quizzes/quiz/{quizId}/bank', {
        params: { path: { quizId } },
        body: { bankId, count, points: defaultPoints } as any,
      }),
    );
  }
  return saved;
}

// ---------------------------------------------------------------------------
// Feedback responses
// ---------------------------------------------------------------------------

export interface FeedbackResponse {
  _id: string;
  createdAt: string;
  details: Record<string, unknown>;
  user: { _id: string; firstName?: string; lastName?: string; email?: string };
  previousItem?: { name?: string } | null;
  /** False for an answer the student later replaced (history views only). */
  isCurrent: boolean;
  /** The mode the student answered in (study mode is how phones answer). */
  mode: 'strict' | 'study';
}

function toResponse(s: any): FeedbackResponse {
  return {
    _id: toId(s._id),
    createdAt: s.createdAt,
    details: s.details ?? {},
    user: {
      _id: toId(s.user?._id),
      firstName: s.user?.firstName,
      lastName: s.user?.lastName,
      email: s.user?.email,
    },
    previousItem: s.previousItem ? { name: s.previousItem.name } : null,
    isCurrent: s.isCurrentVersion !== false,
    mode: s.mode === 'study' ? 'study' : 'strict',
  };
}

/**
 * GET /courses/{courseId}/item/{feedbackId}/feedback/submissions: each
 * student's current answer, newest first. Search matches name or email;
 * choice values come back as their labels.
 */
export function useFeedbackResponses(
  courseId: string,
  feedbackId: string | undefined,
  page: number,
  search: string,
  cohortId?: string,
) {
  return useQuery({
    queryKey: ['studio', 'feedback-responses', feedbackId, page, search, cohortId ?? ''],
    enabled: !!feedbackId,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const raw = unwrap(
        await api.GET(
          '/api/courses/{courseId}/item/{feedbackId}/feedback/submissions',
          {
            params: {
              path: { courseId, feedbackId: feedbackId! },
              query: {
                page: String(page),
                limit: '20',
                search,
                ...(cohortId ? { cohortId } : {}),
              },
            },
          },
        ),
      ) as unknown as { submissions: any[]; total: number; totalPages: number };
      return {
        total: raw.total ?? 0,
        totalPages: raw.totalPages ?? 1,
        responses: (raw.submissions ?? []).map(toResponse),
      };
    },
  });
}

/** One student's answers to a form, newest first, including ones they replaced. */
export function useStudentFeedbackHistory(
  courseId: string,
  feedbackId: string,
  userId: string | undefined,
) {
  return useQuery({
    queryKey: ['studio', 'feedback-history', feedbackId, userId],
    enabled: !!userId,
    queryFn: async () => {
      const raw = unwrap(
        await api.GET(
          '/api/courses/{courseId}/item/{feedbackId}/feedback/submissions',
          {
            params: {
              path: { courseId, feedbackId },
              query: { page: '1', limit: '50', search: '', userId: userId!, history: 'all' },
            },
          },
        ),
      ) as unknown as { submissions: any[] };
      return (raw.submissions ?? []).map(toResponse);
    },
  });
}

export interface QuestionSummary {
  key: string;
  title: string;
  kind: string;
  answered: number;
  counts?: Record<string, number>;
  average?: number;
  latestTexts?: string[];
}

/** GET …/feedback/summary: counts and averages over every current answer (no cap). */
export function useFeedbackSummary(
  courseId: string,
  feedbackId: string | undefined,
  cohortId?: string,
) {
  return useQuery({
    queryKey: ['studio', 'feedback-summary', feedbackId, cohortId ?? ''],
    enabled: !!feedbackId,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/courses/{courseId}/item/{feedbackId}/feedback/summary', {
          params: {
            path: { courseId, feedbackId: feedbackId! },
            query: cohortId ? { cohortId } : {},
          },
        }),
      ) as unknown as { total: number; questions: QuestionSummary[] },
  });
}

export interface CourseFeedbackForm {
  id: string;
  name: string;
  moduleId: string;
  sectionId: string;
  moduleName: string;
  sectionName: string;
  aboutName: string;
  responses: number;
}

/** GET …/versions/{versionId}/feedback/forms: every form in course order with its current responses. */
export function useCourseFeedbackForms(
  courseId: string,
  versionId: string,
  cohortId?: string,
) {
  return useQuery({
    queryKey: ['studio', 'feedback-forms', versionId, cohortId ?? ''],
    queryFn: async () =>
      (
        unwrap(
          await api.GET('/api/courses/{courseId}/versions/{versionId}/feedback/forms', {
            params: {
              path: { courseId, versionId },
              query: cohortId ? { cohortId } : {},
            },
          }),
        ) as unknown as { forms: CourseFeedbackForm[] }
      ).forms ?? [],
  });
}

const feedbackSettingsKey = (versionId: string) => ['studio', 'feedback-settings', versionId] as const;

/** Whether students can send feedback in study mode (GET …/feedback/settings). On by default. */
export function useFeedbackSettings(courseId: string, versionId: string) {
  return useQuery({
    queryKey: feedbackSettingsKey(versionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/courses/{courseId}/versions/{versionId}/feedback/settings', {
          params: { path: { courseId, versionId } },
        }),
      ) as unknown as { studyModeFeedback: boolean },
  });
}

/** Turns study-mode feedback on or off (PUT …/feedback/settings). */
export function useUpdateFeedbackSettings(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (studyModeFeedback: boolean) =>
      unwrap(
        await api.PUT('/api/courses/{courseId}/versions/{versionId}/feedback/settings', {
          params: { path: { courseId, versionId } },
          body: { studyModeFeedback },
        }),
      ) as unknown as { studyModeFeedback: boolean },
    onSuccess: (data) => {
      queryClient.setQueryData(feedbackSettingsKey(versionId), data);
      // Students' course settings carry it too.
      void queryClient.invalidateQueries({ queryKey: ['course-settings'] });
    },
  });
}

export interface FeedbackDownload {
  format: 'xlsx' | 'csv';
  history?: 'latest' | 'all';
  cohortId?: string;
  /** Course CSV only: every answer, or one row per student per video. */
  type?: 'all' | 'watch';
}

/** The file name from Content-Disposition (filename* first), or a fallback. */
function fileNameFrom(response: Response | undefined, fallback: string) {
  const header = response?.headers.get('content-disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : fallback;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportQuery({ format, history, cohortId, type }: FeedbackDownload) {
  return {
    format,
    ...(history && history !== 'latest' ? { history } : {}),
    ...(cohortId ? { cohortId } : {}),
    ...(type ? { type } : {}),
  };
}

/** Downloads one form's responses (it needs the auth header, so it can't be a plain link). */
export async function downloadFeedbackForm(
  courseId: string,
  feedbackId: string,
  options: FeedbackDownload,
): Promise<string> {
  const { data, error, response } = await api.GET(
    '/api/courses/{courseId}/item/{feedbackId}/feedback/export',
    {
      params: { path: { courseId, feedbackId }, query: exportQuery(options) as never },
      parseAs: 'blob',
    },
  );
  if (error || !data) throw new Error('Couldn’t prepare the file. Please try again.');
  const name = fileNameFrom(response, `feedback-responses.${options.format}`);
  saveBlob(data as Blob, name);
  return name;
}

/** Downloads the whole course's feedback as a workbook or CSV. */
export async function downloadCourseFeedback(
  courseId: string,
  versionId: string,
  options: FeedbackDownload,
): Promise<string> {
  const { data, error, response } = await api.GET(
    '/api/courses/{courseId}/versions/{versionId}/feedback/export',
    {
      params: { path: { courseId, versionId }, query: exportQuery(options) as never },
      parseAs: 'blob',
    },
  );
  if (error || !data) throw new Error('Couldn’t prepare the file. Please try again.');
  const name = fileNameFrom(response, `course-feedback.${options.format}`);
  saveBlob(data as Blob, name);
  return name;
}

// ---------------------------------------------------------------------------
// Quiz results
// ---------------------------------------------------------------------------

export interface QuizAnalytics {
  totalAttempts: number;
  submissions: number;
  passRate: number;
  averageScore: number;
  averagePercentage: number;
}

export interface QuizQuestionPerformance {
  questionId: string;
  correctRate: number;
  averageScore: number;
}

export interface QuizAttemptResult {
  id: string;
  attemptId: string;
  userId: string;
  submittedAt: string;
  status: 'PASSED' | 'FAILED' | 'PENDING' | string;
  score: number;
  /** Leaves out written answers until they are marked. */
  maxScore: number;
  /** Written answers in this attempt are waiting for a teacher. */
  pendingReview: boolean;
  user: { firstName?: string; lastName?: string; email?: string };
  questions: {
    questionId: string;
    status: string;
    score: number;
    feedback?: string;
  }[];
}

/** GET /quizzes/quiz/{id}/analytics and /performance: headline numbers and per-question correct rates. */
export function useQuizAnalytics(quizId: string | undefined) {
  return useQuery({
    queryKey: ['studio', 'quiz-analytics', quizId],
    enabled: !!quizId,
    queryFn: async () => {
      const [analytics, performance] = await Promise.all([
        api
          .GET('/api/quizzes/quiz/{quizId}/analytics', {
            params: { path: { quizId: quizId! } },
          })
          .then(unwrap),
        api
          .GET('/api/quizzes/quiz/{quizId}/performance', {
            params: { path: { quizId: quizId! } },
          })
          .then(unwrap),
      ]);
      return {
        analytics: analytics as unknown as QuizAnalytics,
        performance: (
          (performance as unknown as QuizQuestionPerformance[]) ?? []
        ).map((p) => ({ ...p, questionId: toId(p.questionId as never) })),
      };
    },
  });
}

function toAttempt(s: any): QuizAttemptResult {
  const g = s.gradingResult ?? {};
  return {
    id: toId(s._id),
    attemptId: toId(s.attemptId),
    userId: toId(s.userId),
    submittedAt: s.submittedAt,
    status: g.gradingStatus ?? 'PENDING',
    score: g.totalScore ?? 0,
    maxScore: g.totalMaxScore ?? 0,
    pendingReview: g.pendingReview === true,
    // The backend sends the whole user document; only these fields are used.
    user: {
      firstName: s.userInfo?.firstName,
      lastName: s.userInfo?.lastName,
      email: s.userInfo?.email,
    },
    questions: (g.overallFeedback ?? []).map((q: any) => ({
      questionId: toId(q.questionId),
      status: q.status,
      score: q.score ?? 0,
      feedback: q.answerFeedback,
    })),
  };
}

export type AttemptSort = 'date_desc' | 'date_asc' | 'score_desc' | 'score_asc';

/** GET /quizzes/quiz/{id}/submissions: one row per submitted attempt, paged, with status filter, search and sort. */
export function useQuizAttempts(
  quizId: string | undefined,
  opts: {
    page: number;
    limit: number;
    status?: 'PASSED' | 'FAILED' | 'PENDING';
    /** Only attempts with written answers waiting for a teacher. */
    pendingReview?: boolean;
    search?: string;
    sort?: AttemptSort;
  },
) {
  return useQuery({
    queryKey: ['studio', 'quiz-attempts', quizId, opts],
    enabled: !!quizId,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const raw = unwrap(
        await api.GET('/api/quizzes/quiz/{quizId}/submissions', {
          params: {
            path: { quizId: quizId! },
            query: {
              currentPage: opts.page,
              limit: opts.limit,
              sort: opts.sort ?? 'date_desc',
              ...(opts.status ? { gradeStatus: opts.status } : {}),
              ...(opts.pendingReview ? { pendingReview: 'true' } : {}),
              ...(opts.search ? { search: opts.search } : {}),
            } as never,
          },
        }),
      ) as unknown as { data: any[]; totalCount: number; totalPages: number };
      return {
        total: raw.totalCount ?? 0,
        totalPages: raw.totalPages ?? 1,
        attempts: (raw.data ?? []).map(toAttempt),
      };
    },
  });
}

/** POST /quizzes/quiz/{id}/user/{userId}/reset-attempts: gives a student their full attempt allowance again. */
export function useResetQuizAttempts(quizId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) =>
      unwrap(
        await api.POST(
          '/api/quizzes/quiz/{quizId}/user/{userId}/reset-attempts',
          { params: { path: { quizId, userId } } },
        ),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ['studio', 'quiz-attempts', quizId],
      }),
  });
}

/**
 * GET /quizzes/quiz/{id}/attempts/{attemptId}: what the student wrote, by
 * question id. The submissions list has scores and feedback but no answers.
 */
export function useWrittenAnswers(
  quizId: string,
  attemptId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['studio', 'quiz-written-answers', quizId, attemptId],
    enabled,
    queryFn: async () => {
      const attempt = unwrap(
        await api.GET('/api/quizzes/quiz/{quizId}/attempts/{attemptId}', {
          params: { path: { quizId, attemptId } },
        }),
      ) as unknown as {
        answers?: { questionId: never; answer?: { answerText?: string } }[];
      };
      return new Map(
        (attempt.answers ?? []).map((a) => [
          toId(a.questionId),
          a.answer?.answerText ?? '',
        ]),
      );
    },
  });
}

/**
 * Questions by id, for attempts whose questions aren't in the editor's list
 * (removed since, or from another of the quiz's banks).
 */
export function useQuestionsById(ids: string[]) {
  return useQueries({
    queries: ids.map((questionId) => ({
      queryKey: ['studio', 'question', questionId],
      queryFn: async () =>
        fromWire(
          unwrap(
            await api.GET('/api/quizzes/questions/{questionId}', {
              params: { path: { questionId } },
            }),
          ),
        ),
    })),
    combine: (results) => ({
      isPending: results.some((r) => r.isPending),
      questions: results.flatMap((r) => (r.data ? [r.data] : [])),
    }),
  });
}

/** A teacher's mark for one written answer. */
export interface WrittenMark {
  score: number;
  /** The question's full marks. */
  points: number;
  feedback: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The attempt's totals once its written answers have these marks. A PENDING
 * answer isn't in the attempt's maximum yet, so its points are added; an answer
 * that was marked before is already in both totals.
 */
export function markedTotals(
  attempt: QuizAttemptResult,
  marks: Map<string, WrittenMark>,
): { score: number; maxScore: number } {
  let { score, maxScore } = attempt;
  for (const q of attempt.questions) {
    const mark = marks.get(q.questionId);
    if (!mark) continue;
    score += mark.score - q.score;
    if (q.status === 'PENDING') maxScore += mark.points;
  }
  return { score: round2(score), maxScore: round2(maxScore) };
}

/**
 * POST /quizzes/quiz/{id}/submission/{submissionId}/regrade. The backend
 * replaces the whole per-question list and takes the attempt off the review
 * list, so every question is sent back and every written answer needs a mark.
 */
export function useMarkAttempt(quizId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      attempt,
      marks,
      result,
    }: {
      attempt: QuizAttemptResult;
      marks: Map<string, WrittenMark>;
      result: 'PASSED' | 'FAILED';
    }) => {
      const totals = markedTotals(attempt, marks);
      return unwrap(
        await api.POST(
          '/api/quizzes/quiz/{quizId}/submission/{submissionId}/regrade',
          {
            params: { path: { quizId, submissionId: attempt.id } },
            body: {
              totalScore: totals.score,
              totalMaxScore: totals.maxScore,
              gradingStatus: result,
              overallFeedback: attempt.questions.map((q) => {
                const mark = marks.get(q.questionId);
                const feedback = mark ? mark.feedback.trim() : q.feedback;
                return {
                  questionId: q.questionId,
                  status: !mark
                    ? q.status
                    : mark.score >= mark.points
                      ? 'CORRECT'
                      : mark.score > 0
                        ? 'PARTIAL'
                        : 'INCORRECT',
                  score: mark ? mark.score : q.score,
                  ...(feedback ? { answerFeedback: feedback } : {}),
                };
              }),
            } as never,
          },
        ),
      );
    },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['studio', 'quiz-attempts', quizId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['studio', 'quiz-analytics', quizId],
        }),
      ]),
  });
}

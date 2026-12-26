import {
  IQuestionDetails,
  IGradingResult,
  IQuestionAnswer,
  IQuestionAnswerFeedback,
  IAttempt,
  IAttemptDetails,
  IQuizSubmissionExport,
  IQuestionInfo,
  IResponseAnswer,
  ISOLAnswer,
  ISMLAnswer,
  IOTLAnswer,
} from '#quizzes/interfaces/grading.js';
import {
  QuestionAnswerFeedback,
  Submission,
} from '#quizzes/classes/transformers/Submission.js';
import { IQuestionRenderView } from '#quizzes/question-processing/index.js';
import { QuestionProcessor } from '#quizzes/question-processing/QuestionProcessor.js';

import {
  generateRandomParameterMap,
  getSelectedItemTexts,
} from '#quizzes/utils/index.js';
import { GLOBAL_TYPES } from '#root/types.js';
import {
  BaseService,
  IItemRepository,
  ItemType,
  QuestionType,
  MongoDatabase,
  ILotItem,
} from '#shared/index.js';
import { injectable, inject } from 'inversify';
import { ClientSession, ObjectId } from 'mongodb';
import { NotFoundError, BadRequestError, ForbiddenError } from 'routing-controllers';
import { QuestionBankService } from './QuestionBankService.js';
import { QuestionService } from './QuestionService.js';
import { QUIZZES_TYPES } from '../types.js';
import { instanceToPlain } from 'class-transformer';
import { QuizRepository } from '../repositories/providers/mongodb/QuizRepository.js';
import { AttemptRepository } from '../repositories/providers/mongodb/AttemptRepository.js';
import { SubmissionRepository } from '../repositories/providers/mongodb/SubmissionRepository.js';
import { UserQuizMetricsRepository } from '../repositories/providers/mongodb/UserQuizMetricsRepository.js';
import {
  BaseQuestion,
  NATQuestion,
  SMLQuestion,
  SOLQuestion,
} from '../classes/transformers/Question.js';
import { UserQuizMetrics } from '../classes/transformers/UserQuizMetrics.js';
import { Attempt } from '../classes/transformers/Attempt.js';
import {
  FeedbackSubmissionItem,
  QuizItem,
} from '#root/modules/courses/classes/transformers/Item.js';
import {QuestionRepository} from '../repositories/index.js';
import {FeedbackRepository} from '../repositories/providers/mongodb/FeedbackRepository.js';
import {ContentLockService} from '#root/modules/courses/services/ContentLockService.js';
import {COURSES_TYPES} from '#root/modules/courses/types.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {ProgressRepository} from '#root/shared/database/providers/mongo/repositories/ProgressRepository.js';
import type {EnrollmentRepository} from '#root/shared/database/providers/mongo/repositories/EnrollmentRepository.js';
import {ICourseRepository} from '#root/shared/database/interfaces/ICourseRepository.js';
import {ProgressService} from '#root/modules/users/services/ProgressService.js';
import {StudentQuestionRepository} from '#root/modules/studentQuestions/repositories/providers/mongodb/StudentQuestionRepository.js';
import {StudentQuestionService} from '#root/modules/studentQuestions/services/StudentQuestionService.js';
import {
  IStudentQuestionOption,
  IStudentSegmentQuestion,
} from '#root/modules/studentQuestions/classes/transformers/StudentSegmentQuestion.js';
import { STUDENT_QUESTION_TYPES } from '#root/modules/studentQuestions/types.js';
import {getContainer} from '#root/bootstrap/loadModules.js';
import {SETTING_TYPES} from '#root/modules/setting/types.js';
import type {SettingRepository} from '#root/shared/database/providers/mongo/repositories/SettingRepository.js';
import type {StudyViewRepository} from '#root/shared/database/providers/mongo/repositories/StudyViewRepository.js';

const PEER_QUESTION_DEFAULT_POINTS = 0;
const PEER_QUESTION_DEFAULT_TIME_LIMIT_SECONDS = 60;

@injectable()
class AttemptService extends BaseService {
  constructor(
    @inject(QUIZZES_TYPES.QuizRepo)
    private quizRepository: QuizRepository,

    @inject(QUIZZES_TYPES.QuestionRepo)
    private questionRepository: QuestionRepository,

    @inject(QUIZZES_TYPES.AttemptRepo)
    private attemptRepository: AttemptRepository,

    @inject(QUIZZES_TYPES.SubmissionRepo)
    private submissionRepository: SubmissionRepository,

    @inject(QUIZZES_TYPES.UserQuizMetricsRepo)
    private userQuizMetricsRepository: UserQuizMetricsRepository,

    @inject(QUIZZES_TYPES.QuestionService)
    private questionService: QuestionService,

    @inject(QUIZZES_TYPES.QuestionBankService)
    private questionBankService: QuestionBankService,

    @inject(QUIZZES_TYPES.ProgressService)
    private progressService: ProgressService,

    @inject(QUIZZES_TYPES.FeedbackRepo)
    private feedbackRepository: FeedbackRepository,

    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,

    @inject(USERS_TYPES.ProgressRepo)
    private readonly progressRepository: ProgressRepository,

    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,

    @inject(STUDENT_QUESTION_TYPES.StudentQuestionRepo)
    private readonly studentQuestionRepo: StudentQuestionRepository,

    @inject(STUDENT_QUESTION_TYPES.StudentQuestionService)
    private readonly studentQuestionService: StudentQuestionService,

    @inject(GLOBAL_TYPES.Database)
    private readonly database: MongoDatabase,

    @inject(COURSES_TYPES.ContentLockService)
    private readonly contentLockService: ContentLockService,

    @inject(USERS_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo?: EnrollmentRepository,
  ) {
    super(database);
  }

  private async _getQuestionsForAttempt(
    quiz: QuizItem,
    userId: string,
  ): Promise<{
    questionDetails: IQuestionDetails[];
    questionRenderViews: IQuestionRenderView[];
  }> {
    const questionsBankRefs = quiz.details.questionBankRefs || [];
    const selectedQuestionIds: string[] = [];

    for (const questionBankRef of questionsBankRefs) {
      const questionIdsForBank =
        await this.questionBankService.getQuestions(questionBankRef);
      selectedQuestionIds.push(...questionIdsForBank);
    }

    const questionDetails: IQuestionDetails[] = [];
    const questionRenderViews: IQuestionRenderView[] = [];

    // Loop through selectedQuestionIds and fetch each question
    for (const questionId of selectedQuestionIds) {
      const question = (await this.questionService.getByIdWithoutExplanation(
        questionId,
        true,
      )) as BaseQuestion;
      const questionDetail: IQuestionDetails = {
        questionId: new ObjectId(questionId),
        parameterMap: question.isParameterized
          ? generateRandomParameterMap(question.parameters)
          : null,
      };
      questionDetails.push(questionDetail);
      questionRenderViews.push(
        new QuestionProcessor(question).render(questionDetail.parameterMap),
      );
    }

    // Stage-2 crowd questions: append at most one COLLECTING (not-yet-eligible)
    // student-submitted MCQ tied to the video segments immediately preceding
    // this quiz, as an ungraded extra. See CROWD_QUESTION_BANK.md.
    if (quiz._id) {
      const precedingSegmentIds = await this._findPrecedingVideoSegments(
        quiz._id.toString(),
      );
      if (precedingSegmentIds.length > 0) {
        const sq = await this._pickCollectingQuestion(
          precedingSegmentIds,
          userId,
        );
        if (sq) {
          const { renderView, correctLotItemId } =
            this._adaptStudentQuestionToRenderView(sq);
          questionDetails.push({
            questionId: sq._id as ObjectId,
            parameterMap: null,
            source: 'STUDENT_GENERATED',
            peerCorrectLotItemId: correctLotItemId,
          });
          questionRenderViews.push(renderView);
        }
      }
    }

    return { questionDetails, questionRenderViews };
  }

  /**
   * Returns the IDs of VIDEO items that immediately precede the given quiz
   * item in its items group (contiguous run, stopping at any other QUIZ
   * item). Hidden items are skipped.
   */
  private async _findPrecedingVideoSegments(
    quizItemId: string,
  ): Promise<string[]> {
    const itemsGroup = await this.itemRepo.findItemsGroupByItemId(quizItemId);
    if (!itemsGroup || !Array.isArray(itemsGroup.items)) return [];

    const items = itemsGroup.items;
    const quizIndex = items.findIndex(
      it => it._id?.toString() === quizItemId.toString(),
    );
    if (quizIndex === -1) return [];

    const videoIds: string[] = [];
    for (let i = quizIndex - 1; i >= 0; i--) {
      const it = items[i];
      if (it.type === ItemType.QUIZ) break;
      if (it.type === ItemType.VIDEO && !it.isHidden && it._id) {
        videoIds.push(it._id.toString());
      }
    }
    return videoIds;
  }

  /**
   * Picks the COLLECTING crowd question with the fewest responses for the
   * given segments, excluding the current user's own submissions and
   * questions they've already answered. Returns null if none qualify.
   */
  private async _pickCollectingQuestion(
    precedingSegmentIds: string[],
    userId: string,
  ): Promise<IStudentSegmentQuestion | null> {
    const candidates = await this.studentQuestionRepo.findCollectingForSegments({
      segmentIds: precedingSegmentIds,
      excludeUserId: userId,
      limit: 20,
    });
    if (candidates.length === 0) return null;

    const answeredIds = await this.studentQuestionRepo.listAnsweredQuestionIds(
      userId,
      candidates.map(c => (c._id as ObjectId).toString()),
    );
    const answeredSet = new Set(answeredIds);
    return (
      candidates.find(c => !answeredSet.has((c._id as ObjectId).toString())) ??
      null
    );
  }

  /**
   * Converts a single-answer student MCQ into a SOL-shaped render view marked
   * as peer-contributed (ungraded). Also returns the shuffled lot-item id
   * that is correct, so the caller can persist it on the attempt's
   * questionDetails for scoring the ungraded response at capture time.
   */
  private _adaptStudentQuestionToRenderView(
    sq: IStudentSegmentQuestion,
  ): { renderView: IQuestionRenderView; correctLotItemId: ObjectId } {
    const lotItems: ILotItem[] = sq.options.map(
      (option: IStudentQuestionOption) => ({
        _id: new ObjectId(),
        text: option.text,
        explaination: '',
      }),
    );
    const correctLotItemId = lotItems[sq.correctOptionIndex]._id as ObjectId;
    // Shuffle so the correct option isn't always at the same index
    for (let i = lotItems.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [lotItems[i], lotItems[j]] = [lotItems[j], lotItems[i]];
    }
    const renderView = {
      _id: sq._id as ObjectId,
      text: sq.questionText,
      type: 'SELECT_ONE_IN_LOT' as QuestionType,
      isParameterized: false,
      parameters: [],
      hint: undefined,
      timeLimitSeconds: PEER_QUESTION_DEFAULT_TIME_LIMIT_SECONDS,
      points: PEER_QUESTION_DEFAULT_POINTS,
      lotItems,
      isPeerContributed: true,
    } as unknown as IQuestionRenderView;
    return { renderView, correctLotItemId };
  }

  /**
   * Stage-2 capture: for each served crowd (STUDENT_GENERATED) question the
   * student actually answered, record the ungraded response (correctness +
   * optional thumb) via StudentQuestionService.recordPeerResponse, which
   * updates counters and flips the question ELIGIBLE once the gate passes.
   * Best-effort — a submission must never fail because of this.
   */
  private async _capturePeerResponses(
    attempt: IAttempt,
    answers: IQuestionAnswer[],
    userId: string,
  ): Promise<void> {
    const peerQuestionDetails = attempt.questionDetails.filter(
      qd => qd.source === 'STUDENT_GENERATED',
    );
    if (peerQuestionDetails.length === 0) return;

    for (const qd of peerQuestionDetails) {
      const answer = answers.find(
        a => a.questionId.toString() === qd.questionId.toString(),
      );
      if (!answer) continue; // student left the bonus question unanswered

      try {
        const selectedLotItemId = (answer.answer as ISOLAnswer)?.lotItemId;
        const isCorrect =
          !!selectedLotItemId &&
          !!qd.peerCorrectLotItemId &&
          selectedLotItemId.toString() === qd.peerCorrectLotItemId.toString();

        await this.studentQuestionService.recordPeerResponse({
          studentQuestionId: qd.questionId.toString(),
          userId,
          isCorrect,
          thumb: answer.thumb,
        });
      } catch (err) {
        console.warn('crowd-q: failed to capture peer response', err);
      }
    }
  }

  private _buildGradingResult(
    quiz: QuizItem,
    grading: IGradingResult,
  ): Partial<IGradingResult> {
    const result: Partial<IGradingResult> = {};
    if (quiz.details.showScoreAfterSubmission) {
      result.totalScore = grading.totalScore;
      result.totalMaxScore = grading.totalMaxScore;
      result.gradingStatus = grading.gradingStatus;
    }

    if (
      quiz.details.showCorrectAnswersAfterSubmission ||
      quiz.details.showExplanationAfterSubmission
    ) {
      result.overallFeedback = grading.overallFeedback;
    }

    return result;
  }

  private async _grade(
    attemptId: string,
    quizId: string,
    answers: IQuestionAnswer[],
    cohort?: string,
    session?: ClientSession,
  ): Promise<IGradingResult> {
    //1. Fetch the attempt by ID
    const attempt = await this.attemptRepository.getById(
      attemptId,
      quizId,
      cohort,
      session,
    );
    const quiz = await this.quizRepository.getById(
      attempt.quizId.toString(),
      session,
    );
    const feedbacks: IQuestionAnswerFeedback[] = [];
    let totalScore = 0;
    let totalMaxScore = 0;

    // Phase 3: peer-contributed (STUDENT_GENERATED) questions are ungraded.
    // Pre-compute their ids so we can skip them everywhere below.
    const peerQuestionIds = new Set(
      attempt.questionDetails
        .filter(qd => qd.source === 'STUDENT_GENERATED')
        .map(qd => qd.questionId.toString()),
    );

    // Grading is driven by the attempt's own questions: each graded (non-peer)
    // question is scored at most once, from the answer submitted for it.
    // Answers for questions outside the attempt are never graded (save()
    // already rejects them; this keeps grading safe on its own).
    const answersByQuestionId = new Map<string, IQuestionAnswer>();
    for (const answer of answers ?? []) {
      const id = answer?.questionId?.toString();
      if (id && !answersByQuestionId.has(id)) {
        answersByQuestionId.set(id, answer);
      }
    }

    // Descriptive (essay) questions are reviewed by an instructor, not graded
    // automatically: they must still be answered, but are left out of the
    // score and of pass/fail.
    const reviewQuestionIds = new Set<string>();

    let requiredAnswerCount = 0;
    let answeredCount = 0;
    for (const questionDetail of attempt.questionDetails) {
      if (questionDetail.source === 'STUDENT_GENERATED') continue;
      requiredAnswerCount++;
      const questionId = questionDetail.questionId.toString();
      const question = await this.questionService.getById(questionId, true);
      const needsReview = question.type === 'DESCRIPTIVE';
      if (needsReview) {
        reviewQuestionIds.add(questionId);
      } else {
        totalMaxScore +=
          typeof question.points === 'number' && question.points > 0
            ? question.points
            : 1;
      }

      const answer = answersByQuestionId.get(questionId);
      if (!answer) continue;
      answeredCount++;

      // to get selected answers in text
      const selectedAnswerTexts = getSelectedItemTexts(question, answer.answer);
      const feedback: IQuestionAnswerFeedback = await new QuestionProcessor(
        question,
      ).grade(
        answer.answer,
        quiz,
        questionDetail.parameterMap,
        selectedAnswerTexts,
      );
      const res = instanceToPlain(new QuestionAnswerFeedback(feedback));
      feedbacks.push(res as IQuestionAnswerFeedback);
      if (needsReview) continue;
      totalScore += feedback.score;
    }

    // Completion check: every graded (non-peer) question in the attempt must
    // have an answer. Peer-contributed questions are optional and don't
    // affect completion.
    if (answeredCount !== requiredAnswerCount) {
      const result: IGradingResult = {
        gradingStatus: 'FAILED',
        overallFeedback: feedbacks,
        totalMaxScore,
        totalScore,
        gradedAt: new Date(),
        gradedBy: 'system',
      };
      return result;
    }

    const effectivePassThreshold =
      process.env.E2E_TESTING === 'true'?
      0 : quiz.details.passThreshold;

    const pendingReview = reviewQuestionIds.size > 0;

    // If totalMaxScore is zero (e.g. quiz with only peer questions), treat as
    // PASSED - unless the quiz has descriptive questions, in which case
    // nothing was graded automatically and the result waits for an instructor.
    let gradingStatus: IGradingResult['gradingStatus'];
    if (totalMaxScore === 0) {
      gradingStatus = pendingReview ? 'PENDING' : 'PASSED';
    } else {
      gradingStatus =
        totalScore / totalMaxScore >= effectivePassThreshold
          ? 'PASSED'
          : 'FAILED';
    }
    const result: IGradingResult = {
      gradingStatus,
      overallFeedback: feedbacks,
      totalMaxScore,
      totalScore,
      gradedAt: new Date(),
      gradedBy: 'system',
      ...(pendingReview ? {pendingReview: true} : {}),
    };

    return result;
  }

  /**
   * Check if the quiz has already been completed by checking if a watchTime entry
   * with endTime exists for this user and quiz.
   */
  private async _isQuizAlreadyCompleted(
    userId: string,
    quizId: string,
    session?: ClientSession,
  ): Promise<boolean> {
    const watchTimes = await this.progressRepository.getWatchTime(
      userId,
      quizId,
      undefined,
      undefined,
      undefined,
      session,
    );

    if (!watchTimes || watchTimes.length === 0) {
      return false;
    }

    return watchTimes.some(
      wt => wt.endTime !== null && wt.endTime !== undefined,
    );
  }

  /**
   * Update user progress after quiz submission based on the grading result.
   * Only updates if the quiz hasn't been completed before.
   * - If PASSED: currentItem advances to next item
   * - If FAILED: currentItem goes back to previous video
   */
  private async _updateProgressAfterQuizSubmit(
    userId: string,
    quizId: string,
    gradingStatus: 'PASSED' | 'FAILED',
    session?: ClientSession,
  ): Promise<void> {
    const alreadyCompleted = await this._isQuizAlreadyCompleted(
      userId,
      quizId,
      session,
    );

    if (alreadyCompleted) {
      return;
    }
  }

  async attempt(
    userId: string | ObjectId,
    quizId: string,
    cohortId?: string
  ): Promise<{ attemptId: string; questionRenderViews: IQuestionRenderView[] }> {
    // Before the transaction, so a refusal creates no metrics and uses no attempt.
    await this.contentLockService.assertOpenForUser(userId.toString(), quizId);
    await this.progressService.assertNoRewatchPending(
      userId.toString(),
      quizId,
      cohortId,
    );

    return this._withTransaction(async session => {


      //1. Check if UserQuizMetrics exists for the user and quiz
      let metrics = await this.userQuizMetricsRepository.get(
        userId,
        quizId,
        cohortId,
        session,
      );

      const quiz = await this.quizRepository.getById(quizId, session);

      if (!quiz) {
        throw new NotFoundError(`Quiz with ID ${quizId} not found`);
      }

      const userObjecId = new ObjectId(userId);
      const quizObjecId = new ObjectId(quizId);
      const cohortObjectId = cohortId ? new ObjectId(cohortId) : undefined;     
      
      if (!metrics) {
        //1a If not, create a new UserQuizMetrics
        const newMetrics: UserQuizMetrics = new UserQuizMetrics(
          userObjecId,
          quizObjecId,
          quiz.details.maxAttempts,
          cohortObjectId
        );
        //1b Create new UserQuizMetrics
        await this.userQuizMetricsRepository.create(newMetrics, session);

        metrics = await this.userQuizMetricsRepository.get(
          userId,
          quizId,
          cohortId,
          session,
        );
        metrics = {...metrics,
          userId: new ObjectId(metrics.userId),
          quizId: new ObjectId(metrics.quizId),
          latestAttemptId: metrics.latestAttemptId ? new ObjectId(metrics.latestAttemptId): null,
          latestSubmissionResultId:metrics.latestSubmissionResultId ?
            new ObjectId(metrics.latestSubmissionResultId) :null,
          attempts: metrics.attempts.map(attempt => ({
            ...attempt,
            attemptId: new ObjectId(attempt.attemptId),
            submissionResultId: attempt.submissionResultId ? new ObjectId(attempt.submissionResultId): null,
          })),
        }
      }

      // Ensure metrics exists after creation/fetch
      if (!metrics || !metrics._id) {
        throw new BadRequestError(
          'Unable to get or create quiz metrics for user',
        );
      }

      //2. Check if the quiz is of type 'DEADLINE' and if the deadline has passed
      if (
        quiz.details.quizType === 'DEADLINE' &&
        quiz.details.deadline < new Date()
      ) {
        throw new BadRequestError('Quiz deadline has passed');
      }

      //3. Check if available attempts > 0
      if (metrics.remainingAttempts <= 0 && quiz.details.maxAttempts !== -1) {
        throw new BadRequestError('No available attempts left for this quiz');
      }

      //4. Fetch questions for the quiz attempt
      const { questionDetails, questionRenderViews } =
        await this._getQuestionsForAttempt(quiz, userObjecId.toString());


      //5. Create a new attempt

      const newAttempt = new Attempt(quizObjecId, userObjecId, questionDetails, cohortObjectId);

      const attemptId = await this.attemptRepository.create(
        newAttempt,
        session,
      );

      const attemptObjectId = new ObjectId(attemptId);

      //6. Update UserQuizMetrics with the new attempt
      metrics.latestAttemptStatus = 'ATTEMPTED';
      metrics.latestAttemptId = attemptObjectId;

      // if the quiz maxAttempts is -1, the no need to changes remainingAttempts
      metrics.remainingAttempts =
        quiz.details.maxAttempts === -1 ? -1 : metrics.remainingAttempts - 1;
      metrics.attempts.push({ attemptId: attemptObjectId });
      const updatedMetrics = await this.userQuizMetricsRepository.update(
        metrics._id.toString(),
        metrics,
      );

      //6. Return the attempt ID
      return {
        attemptId,
        questionRenderViews,
        userAttempts: updatedMetrics?.attempts.length,
      };
    });
  }

  async submit(
    userId: string | ObjectId,
    quizId: string,
    attemptId: string,
    answers: IQuestionAnswer[],
    isSkipped?: boolean,
    courseId?: string,
    courseVersionId?: string,
    watchItemId?: string,
    cohortId?: string,
    moduleId?: string,
    sectionId?: string,
  ): Promise<Partial<IGradingResult> | null> {
    /* -------------------- READS OUTSIDE TRANSACTION -------------------- */

    // Course version is active or not
    if(courseVersionId){
      const versionStatus=await this.courseRepo.getCourseVersionStatus(courseVersionId);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is inactive, you can't submit quizzes");
      }
    }

    // 1. Fetch quiz
    const quiz = await this.quizRepository.getById(quizId);
    if (!quiz) {
      throw new NotFoundError(`Quiz with ID ${quizId} not found`);
    }

    // 2. Check existing submission (idempotency)
    const existingSubmission = await this.submissionRepository.get(
      quizId,
      userId,
      attemptId,
      cohortId
    );
    if (existingSubmission) {
      return existingSubmission.gradingResult
        ? this._buildGradingResult(quiz, existingSubmission.gradingResult)
        : null;
    }

    /* -------------------- TRANSACTION (STATE MUTATION ONLY) -------------------- */

    let submissionId: string | undefined;
    let gradingResult: IGradingResult | undefined;
    let isFirst: Boolean;
    await this._withTransaction(async session => {
      // Save answers (this method should NOT start its own transaction anymore)
      const saveResult = await this.save(
        userId,
        quizId,
        attemptId,
        answers,
        cohortId,
        isSkipped,
      );
      if (saveResult?.status !== 'saved') {
        throw new BadRequestError(
          saveResult?.message ?? 'Failed to save answers',
        );
      }

      // Fetch metrics inside transaction (it is being updated)
      const metrics = await this.userQuizMetricsRepository.get(
        userId,
        quizId,
        cohortId,
        session,
      );

      if (!metrics) {
        throw new NotFoundError(
          `UserQuizMetrics for user ${userId} and quiz ${quizId} not found`,
        );
      }

      if (metrics.attempts.length === 0) {
        console.log("Metrices lenght is: ", metrics.attempts.length);
        isFirst = true
      } else {
        isFirst = false
      }

      if (isSkipped) {
        metrics.latestAttemptStatus = 'SKIPPED';
        metrics.skipCount += 1;

        metrics.attempts.push({
          attemptId: new ObjectId(attemptId),
        });

        await this.userQuizMetricsRepository.update(
          metrics._id.toString(),
          metrics,
          session,
        );

        return;
      }

      // Create submission
      const submission = new Submission(
        new ObjectId(quizId),
        new ObjectId(userId),
        new ObjectId(attemptId),
        cohortId ? new ObjectId(cohortId) : undefined
      );
      submissionId = await this.submissionRepository.create(
        submission,
        session,
      );

      // Update metrics
      metrics.latestSubmissionResultId = new ObjectId(submissionId);
      metrics.latestAttemptStatus = 'SUBMITTED';

      metrics.attempts = metrics.attempts.map(attempt =>
        attempt.attemptId.toString() === attemptId
          ? { ...attempt, submissionResultId: new ObjectId(submissionId) }
          : attempt,
      );

      const result = await this.userQuizMetricsRepository.update(
        metrics._id.toString(),
        metrics,
        session,
      );
    });

    /* -------------------- GRADING (NO TRANSACTION) -------------------- */

    if (isSkipped || !submissionId) {
      return null;
    }

    gradingResult = await this._grade(attemptId, quizId, answers);
    gradingResult = {
      ...gradingResult,
      overallFeedback: gradingResult.overallFeedback.map(each => ({
        ...each,
        questionId: new ObjectId(each.questionId),
      })),
    };

    // Stage-2 crowd-question capture: best-effort, never blocks submission.
    const attemptForCapture = await this.attemptRepository.getById(
      attemptId,
      quizId,
      cohortId,
    );
    if (attemptForCapture) {
      await this._capturePeerResponses(
        attemptForCapture,
        answers,
        userId.toString(),
      );
    }

    const isItemCompleted = await this.progressRepository.isItemCompleted(
      userId.toString(),
      courseId,
      courseVersionId,
      quizId,
      cohortId,
    )
    /* -------------------- UPDATE SUBMISSION (SMALL WRITE) -------------------- */
    await this.submissionRepository.update(submissionId, { gradingResult });

    const isPassed = gradingResult.gradingStatus === "PASSED"
    // A PENDING result waits for an instructor's review (see
    // QuizService.regradeSubmission): the learner is neither moved on nor
    // sent back to the previous video.
    const isPendingReview = gradingResult.gradingStatus === 'PENDING';
    if (!isSkipped && !isPendingReview && (!isItemCompleted || isPassed)) {
      // Resolve the quiz's actual moduleId/sectionId rather than trusting
      // progress.currentModule/currentSection, which can be stale if the
      // student's cursor has drifted ahead via optimistic UI. Without this,
      // getNextItemInSequence checks "is this the last item" against the
      // wrong section and never rolls over into the next module.
      let quizModuleId: string | undefined;
      let quizSectionId: string | undefined;
      const quizItemsGroup = await this.itemRepo.findItemsGroupByItemId(quizId);
      if (quizItemsGroup?._id) {
        const quizVersion = await this.courseRepo.findVersionByItemGroupId(
          quizItemsGroup._id.toString(),
        );
        if (quizVersion) {
          for (const mod of quizVersion.modules) {
            const sec = mod.sections.find(
              s => s.itemsGroupId?.toString() === quizItemsGroup._id.toString(),
            );
            if (sec) {
              quizModuleId = mod.moduleId?.toString();
              quizSectionId = sec.sectionId?.toString();
              break;
            }
          }
        }
      }
      await this.progressService.handleQuizeProgressAfterSubmission(userId, quizId, courseId, courseVersionId, isPassed, watchItemId, cohortId, quizModuleId, quizSectionId);
    }

    if (!isSkipped && isPassed && !isItemCompleted) {
      await this.progressService.refreshPercentAfterQuizPass(
        userId.toString(),
        quizId,
        courseId,
        courseVersionId,
        cohortId,
      );
    }

    /* -------------------- RETURN BASED ON QUIZ SETTINGS -------------------- */

    return this._buildGradingResult(quiz, gradingResult);
  }

  /**
   * The cohort a submission belongs to, from the student's own enrollment. A
   * client-sent cohort is used only when the student is enrolled through it.
   */
  private async resolveFeedbackCohort(
    userId: string,
    courseId: string,
    courseVersionId: string,
    clientCohortId?: string,
  ): Promise<string | undefined> {
    if (!this.enrollmentRepo) return clientCohortId;
    if (clientCohortId) {
      const viaClient = await this.enrollmentRepo.findEnrollment(
        userId,
        courseId,
        courseVersionId,
        clientCohortId,
      );
      if (viaClient) return clientCohortId;
    }
    const enrollment = await this.enrollmentRepo.findEnrollment(
      userId,
      courseId,
      courseVersionId,
    );
    return enrollment?.cohortId ? enrollment.cohortId.toString() : undefined;
  }

  async submitFeedBackForm(
    userId: string,
    courseId: string,
    courseVersionId: string,
    feedbackFormId: string,
    details: Record<string, any>,
    clientCohortId?: string,
    mode: 'strict' | 'study' = 'strict',
  ): Promise<string> {
    await this.contentLockService.assertOpenForUser(userId, feedbackFormId);
    // Study mode is how phones answer (strict mode is PC-only), so the course
    // decides whether study-mode answers are accepted. Default: yes.
    const study = mode === 'study' ? this.studyModeDeps() : null;
    if (
      study &&
      !(await study.settings.isStudyModeFeedbackAllowed(
        courseId,
        courseVersionId,
      ))
    ) {
      throw new ForbiddenError(
        'Your course team accepts feedback only in strict mode.',
      );
    }
    const cohortId = await this.resolveFeedbackCohort(
      userId,
      courseId,
      courseVersionId,
      clientCohortId,
    );
    return this._withTransaction(async session => {
      // Course version is active or not
      const versionStatus =
        await this.courseRepo.getCourseVersionStatus(courseVersionId);
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          "This course version is inactive, you can't Submit feedback form",
        );
      }

      // 1. Validate Item Group
      const ItemsGroup = await this.itemRepo.findItemsGroupByItemId(
        feedbackFormId,
        session,
      );
      if (!ItemsGroup)
        throw new NotFoundError(
          'No item group found for the provided feedback form.',
        );

      // 2. Find feedback item, in section order
      // Same order and visibility as course progression (hidden or deleted
      // items are not "the lesson before" a form).
      const items = [...ItemsGroup.items]
        .filter(
          (item: any) =>
            item._id.toString() === feedbackFormId ||
            (!item.isHidden && !item.isDeleted),
        )
        .sort((x, y) =>
          String(x.order ?? '').localeCompare(String(y.order ?? '')),
        );
      const feedbackIndex = items.findIndex(
        item => item._id.toString() === feedbackFormId,
      );
      if (feedbackIndex === -1)
        throw new NotFoundError(
          'Feedback form item not found inside the item group.',
        );

      // 3. The lesson the form is about. A form first in its section is a
      //    general form about no particular lesson.
      const previousItem = feedbackIndex > 0 ? items[feedbackIndex - 1] : null;
      const previousItemId = previousItem ? previousItem._id.toString() : null;
      const previousItemType = previousItem ? previousItem.type : null;

      // 4. A form after a video waits until the video is finished: in strict
      //    mode, completed; in study mode, studied (a recorded study view).
      //    Study mode never reads or changes strict progress.
      if (previousItemType === 'VIDEO' && study) {
        const views = await study.studyViews.findViews(
          courseVersionId,
          [userId],
          [previousItemId],
        );
        if (!views.length) {
          throw new ForbiddenError(
            'Watch the previous video in study mode before sending this feedback.',
          );
        }
      } else if (previousItemType === 'VIDEO') {
        const isPreviousWatched = await this.progressRepository.isItemCompleted(
          userId,
          courseId,
          courseVersionId,
          previousItemId,
          cohortId,
        );
        if (!isPreviousWatched) {
          throw new ForbiddenError(
            'Watch the previous video before sending this feedback.',
          );
        }
      }

      // 5. Prevent feedback on feedback items
      if (previousItemType === 'FEEDBACK') {
        throw new BadRequestError(
          'Feedback cannot be submitted for a previous feedback item.',
        );
      }

      // 6. Validate the feedback form
      const feedbackForm = await this.feedbackRepository.getFormById(
        feedbackFormId,
        session,
      );
      if (!feedbackForm) {
        throw new NotFoundError(
          `Feedback form with ID ${feedbackFormId} does not exist.`,
        );
      }

      // 7. The new answer replaces the student's earlier ones (kept as history)
      await this.feedbackRepository.markReplaced(
        userId,
        feedbackFormId,
        session,
      );

      // 8. Create new feedback submission record
      const now = new Date();
      const newFeedbackSubmission: FeedbackSubmissionItem = {
        userId: new ObjectId(userId),
        courseId: new ObjectId(courseId),
        courseVersionId: new ObjectId(courseVersionId),
        ...(cohortId ? {cohortId: new ObjectId(cohortId)} : {}),
        details,
        feedbackFormId: new ObjectId(feedbackFormId),
        previousItemId: previousItemId ? new ObjectId(previousItemId) : null,
        previousItemType,
        isCurrent: true,
        mode,
        createdAt: now,
        updatedAt: now,
      };

      await this.feedbackRepository.createFeedback(
        newFeedbackSubmission,
        session,
      );

      return 'Your feedback has been submitted successfully. Thank you for your response!';
    });
  }

  /** The signed-in student's current answer to a feedback form, or null. */
  async getMyFeedback(
    userId: string,
    feedbackFormId: string,
  ): Promise<{
    details: Record<string, any>;
    createdAt: Date;
    mode: 'strict' | 'study';
  } | null> {
    const current = await this.feedbackRepository.findCurrentForUser(
      userId,
      feedbackFormId,
    );
    return current
      ? {
          details: current.details ?? {},
          createdAt: current.createdAt,
          mode: current.mode === 'study' ? 'study' : 'strict',
        }
      : null;
  }

  /**
   * The course setting and study views, resolved only for study-mode
   * submissions so strict ones never depend on them.
   */
  protected studyModeDeps(): {
    settings: Pick<SettingRepository, 'isStudyModeFeedbackAllowed'>;
    studyViews: Pick<StudyViewRepository, 'findViews'>;
  } {
    const container = getContainer();
    return {
      settings: container.get<SettingRepository>(SETTING_TYPES.SettingRepo),
      studyViews: container.get<StudyViewRepository>(USERS_TYPES.StudyViewRepo),
    };
  }

  private async _normalizeAnswers(answers: IQuestionAnswer[]) {
  return answers.map((item) => {
    const normalizedQuestionId =
      item.questionId instanceof ObjectId
        ? item.questionId
        : new ObjectId(item.questionId);

    let normalizedAnswer = item.answer;

    switch (item.questionType) {
      case "SELECT_ONE_IN_LOT":
        normalizedAnswer = {
          lotItemId:
            (item.answer as ISOLAnswer).lotItemId instanceof ObjectId
              ? (item.answer as ISOLAnswer).lotItemId
              : new ObjectId((item.answer as ISOLAnswer).lotItemId),
        };
        break;

      case "SELECT_MULTIPLE_IN_LOT":
        normalizedAnswer = {
          lotItemIds: (item.answer as ISMLAnswer).lotItemIds.map((id) =>
            id instanceof ObjectId ? id : new ObjectId(id)
          ),
        };
        break;

      case "ORDER_THE_LOT":
        normalizedAnswer = {
          orders: (item.answer as IOTLAnswer).orders.map((order) => ({
            ...order,
            lotItemId:
              order.lotItemId instanceof ObjectId
                ? order.lotItemId
                : new ObjectId(order.lotItemId),
          })),
        };
        break;

      default:
        // NAT and DES do not need ObjectId normalization
        break;
    }

    return {
      ...item,
      questionId: normalizedQuestionId,
      answer: normalizedAnswer,
    };
  });
}

  /**
   * Every answer must refer to a question that belongs to this attempt, and
   * each question may be answered at most once. Unanswered questions are
   * allowed here (save can be partial); completeness is checked at grading.
   */
  private _assertAnswersMatchAttempt(
    attempt: Pick<IAttempt, 'questionDetails'>,
    answers: IQuestionAnswer[],
  ): void {
    if (!Array.isArray(answers)) {
      throw new BadRequestError('Answers must be an array');
    }
    const attemptQuestionIds = new Set(
      (attempt.questionDetails ?? []).map(qd => qd.questionId.toString()),
    );
    const seen = new Set<string>();
    for (const answer of answers) {
      const questionId = answer?.questionId?.toString();
      if (!questionId || !attemptQuestionIds.has(questionId)) {
        throw new BadRequestError(
          'Each answer must belong to a question in this attempt',
        );
      }
      if (seen.has(questionId)) {
        throw new BadRequestError('Each question can be answered only once');
      }
      seen.add(questionId);
    }
  }

  async save(
    userId: string | ObjectId,
    quizId: string,
    attemptId: string,
    answers: IQuestionAnswer[],
    cohortId?: string,
    isSkipped?: boolean,
  ): Promise<{
    status: 'saved' | 'failed to save';
    message?: string;
  }> {
    /* -------------------- READS OUTSIDE TRANSACTION -------------------- */

    // 1. Fetch quiz
    const quiz = await this.quizRepository.getById(quizId);
    if (!quiz) {
      throw new NotFoundError(`Quiz with ID ${quizId} not found`);
    }

    // 2. Deadline validation
    if (
      quiz.details.quizType === 'DEADLINE' &&
      quiz.details.deadline < new Date()
    ) {
      throw new BadRequestError('Quiz deadline has passed');
    }

    /* -------------------- TRANSACTION (WRITE ONLY) -------------------- */
    try {
      await this._withTransaction(async session => {
        const attempt = await this.attemptRepository.getById(
          attemptId,
          quizId,
          cohortId,
          session,
        );

        if (!attempt) {
          throw new NotFoundError(`Attempt with ID ${attemptId} not found`);
        }

        // Ownership validation
        if (
          attempt.userId.toString() !== userId.toString() ||
          attempt.quizId.toString() !== quizId
        ) {
          throw new BadRequestError(
            'Attempt does not belong to the user or quiz',
          );
        }

        if (!isSkipped) {
          this._assertAnswersMatchAttempt(attempt, answers);
        }

        // Update attempt
        attempt.updatedAt = new Date();

        if (isSkipped) {
          attempt.isSkipped = true;
        } else {
          attempt.answers = await (this._normalizeAnswers(answers));
        }
        await this.attemptRepository.update(attemptId, {...attempt, quizId: new ObjectId(attempt.quizId), userId: new ObjectId(attempt.userId), });
      });

      return {
        status: 'saved',
        message: 'Answers saved successfully',
      };
    } catch (error: any) {
      if (error instanceof Error) {
        throw error;
      }
      throw new BadRequestError('Failed to save answers');
    }
  }

  async getAttempt(
    userId: string | ObjectId,
    quizId: string,
    attemptId: string,
    cohort?: string
  ): Promise<IAttempt> {
    //1. Fetch the attempt by ID
    return this._withTransaction(async session => {
      const attempt = await this.attemptRepository.getById(
        attemptId,
        quizId,
        cohort,
        session,
      );

      if (!attempt) {
        throw new NotFoundError(`Attempt with ID ${attemptId} not found`);
      }
      //2. Check if the attempt belongs to the user and quiz
      if (attempt.userId !== userId || attempt.quizId !== quizId) {
        throw new BadRequestError(
          'Attempt does not belong to the user or quiz',
        );
      }
      return attempt as IAttempt;
    });
  }

  async bulkUpdateUserQuizMetrics(): Promise<{
    updatedCount: number;
    totalCount: number;
  }> {
    const BATCH_SIZE = 5000;
    const bulkOperations: any[] = [];
    let batchCount = 0;
    let updatedCount = 0;

    // Step 1: Get all user_quiz_metrics records
    const metrics = await this.userQuizMetricsRepository.getAll();

    const totalCount = metrics.length; // total records

    for (const metric of metrics) {
      try {
        if (metric.userId && metric.quizId) {
          // Step 2: Find latest attempt for this (userId, quizId)
          // const quiz = await this.quizRepository.getById(metric.quizId.toString());

          // const attemptCount = await this.attemptRepository.countUserAttempts(metric.quizId.toString(), metric.userId.toString());
          // const latestAttempt = await this.attemptRepository.findLatestAttempt(
          //   metric.userId.toString(),
          //   metric.quizId.toString(),
          // );

          // if (/*!latestAttempt ||*/ !quiz && !quiz.details && !attemptCount) continue;

          const normalizedQuizId =
            metric.quizId instanceof ObjectId
              ? metric.quizId
              : new ObjectId(metric.quizId);
          // Step 3: Add to bulk operations
          bulkOperations.push({
            updateOne: {
              filter: { _id: new ObjectId(metric._id) },
              update: {
                $set: {
                  // latestAttemptId: latestAttempt?._id.toString(),
                  // latestAttemptStatus: 'ATTEMPTED',
                  // remainingAttempts: (quiz.details.maxAttempts - attemptCount),
                  quizId: normalizedQuizId,
                },
              },
            },
          });

          // Increment updated count
          updatedCount++;

          // Step 4: Commit in batches
          if (bulkOperations.length === BATCH_SIZE) {
            await this._withTransaction(async session => {
              await this.userQuizMetricsRepository.executeBulkMetricsReset(
                bulkOperations,
                session,
              );
              console.log(
                `✅ Batch ${++batchCount}: Updated ${bulkOperations.length
                } user_quiz_metrics`,
              );
              bulkOperations.length = 0;
            });
          }
        }
      } catch (err) {
        console.error(`Failed to update metric ${metric._id}`, err);
      }
    }

    // Step 5: Final flush
    if (bulkOperations.length > 0) {
      await this._withTransaction(async session => {
        await this.userQuizMetricsRepository.executeBulkMetricsReset(
          bulkOperations,
          session,
        );
        console.log(
          `✅ Final batch: Updated ${bulkOperations.length} user_quiz_metrics`,
        );
      });
    }

    console.log(`🔹 Done! Updated ${updatedCount} / ${totalCount} records`);
    return { updatedCount, totalCount };
  }

  async exportQuizSubmissions(
    quizId: string,
  ): Promise<IQuizSubmissionExport[]> {
    return this._withTransaction(async session => {
      const attempts = await this.attemptRepository.getAttemptsByQuizId(
        quizId,
        session,
      );
      // Transform attempts data as needed for export

      let exportData: IQuizSubmissionExport[] = [];

      const lotItemTextProcessors: Record<
        QuestionType,
        (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => string | string[]
      > = {
        SELECT_ONE_IN_LOT: (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => {
          // For SELECT_ONE_IN_LOT, responseAnswer.answer is a single lotItemId
          let selectedLotItemId: string =
            responseAnswer.answer.lotItemId.toString();

          // Find the lot item text from questionInfo

          const lotItem =
            questionInfo.correctLotItems?.find(
              item => item._id?.toString() === selectedLotItemId,
            ) ||
            questionInfo.incorrectLotItems?.find(
              item => item._id?.toString() === selectedLotItemId,
            ) ||
            (questionInfo.correctLotItem?._id.toString() === selectedLotItemId
              ? questionInfo.correctLotItem
              : undefined);

          if (lotItem) {
            return lotItem.text;
          }
        },
        SELECT_MANY_IN_LOT: (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => {
          // For SELECT_MANY_IN_LOT, responseAnswer.answer is an array of lotItemIds
          let selectedLotItemIds: string[] =
            responseAnswer.answer.lotItemIds?.map(id => id.toString()) || [];

          // Fetch all selectedLotItem texts from questionInfo
          const selectedLotItems: string[] = [];

          selectedLotItemIds.forEach(lotItemId => {
            const selectedLotItem =
              questionInfo.correctLotItems.find(
                item => item._id?.toString() === lotItemId,
              ) ||
              questionInfo.incorrectLotItems.find(
                item => item._id?.toString() === lotItemId,
              );

            if (selectedLotItem) {
              selectedLotItems.push(selectedLotItem.text);
            }
          });

          return selectedLotItems;
        },
        ORDER_THE_LOTS: (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => {
          // Ingore this for now
          return [];
        },
        NUMERIC_ANSWER_TYPE: (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => {
          // For NUMERIC_ANSWER_TYPE, responseAnswer.answer is a numeric value
          const numericAnswer = responseAnswer.answer.value;

          return numericAnswer?.toString();
        },
        DESCRIPTIVE: (
          questionInfo: IQuestionInfo,
          responseAnswer: IResponseAnswer,
        ) => {
          // For DESCRIPTIVE, responseAnswer.answer is a text answer
          const textAnswer = responseAnswer.answer.answerText;

          return textAnswer;
        },
      };

      for (const attempt of attempts) {
        if (!attempt.user) continue;
        const userName = attempt.user.firstName + ' ' + attempt.user?.lastName;

        for (let i = 0; i < attempt.questionDetails.length; i++) {
          const questionDetail = attempt.questionDetails[i];
          const responseAnswer = attempt.answers.find(
            ans => ans.questionId.toString() === questionDetail._id.toString(),
          );

          if (!responseAnswer) continue;

          // QuestionDetail will always have questionText.
          // To fetch response text, we need to fetch the lotItem text from the question's lotItems based on question type.
          const questionType = responseAnswer.questionType;
          // Use the function dispatcher to get the appropriate processor
          const processor = lotItemTextProcessors[questionType];
          if (processor) {
            const reponseText = processor(questionDetail, responseAnswer);

            // Prepare export entry
            exportData.push({
              Name: userName,
              Question: questionDetail.text,
              questionType: questionType,
              Response: Array.isArray(reponseText)
                ? reponseText.join(', ')
                : reponseText || '',
            });
          }
        }
      }

      return exportData;
    });
  }
}

export { AttemptService };

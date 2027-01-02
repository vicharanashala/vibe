import {injectable, inject} from 'inversify';
import {ObjectId} from 'mongodb';
import {ForbiddenError, NotFoundError} from 'routing-controllers';
import {GLOBAL_TYPES} from '#root/types.js';
import {QUIZZES_TYPES} from '../types.js';
import {COURSES_TYPES} from '#root/modules/courses/types.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import type {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import type {ICourseRepository} from '#root/shared/database/interfaces/ICourseRepository.js';
import type {EnrollmentRepository} from '#root/shared/database/providers/mongo/repositories/EnrollmentRepository.js';
import type {StudyQuizResultRepository} from '#root/shared/database/providers/mongo/repositories/StudyQuizResultRepository.js';
import {ContentLockService} from '#root/modules/courses/services/ContentLockService.js';
import {StudyModeError} from '#root/modules/courses/errors/StudyModeError.js';
import {locateItem} from '#root/modules/courses/utils/locateItem.js';
import {ItemType, resolveStudyMode} from '#root/shared/interfaces/models.js';
import type {
  IGradingResult,
  IQuestionAnswer,
} from '#quizzes/interfaces/grading.js';
import type {IQuestionRenderView} from '#quizzes/question-processing/index.js';
import type {QuizItem} from '#root/modules/courses/classes/transformers/Item.js';
import {QuizRepository} from '../repositories/providers/mongodb/QuizRepository.js';
import {QuestionRepository} from '../repositories/providers/mongodb/QuestionRepository.js';
import {
  PracticeAttemptRepository,
  PRACTICE_ATTEMPT_TTL_SECONDS,
} from '../repositories/providers/mongodb/PracticeAttemptRepository.js';
import {QuestionBankService} from './QuestionBankService.js';
import {
  buildGradingResult,
  drawQuizQuestions,
  gradeAnswers,
  QuestionSource,
} from './grading.js';
import {hideExplanationForStartAttempt} from '../utils/functions/hideExplanationForStartAttempt.js';
import {PracticeExpiredError} from '../errors/PracticeExpiredError.js';

/**
 * Study-mode practice attempts on quizzes (spec backend/practice-quizzes,
 * design D5). Graded like strict attempts and shown per the quiz's own
 * after-submission settings, but stored only in practiceAttempts and
 * studyQuizResults.
 *
 * The separation is structural: this service never injects
 * UserQuizMetricsRepository, AttemptRepository, SubmissionRepository or
 * ProgressService, and reads questions straight from QuestionRepository
 * (QuestionService reads quiz_attempts for its statistics). Deadlines,
 * maxAttempts, rewatch rules and linear progression don't apply: practice
 * never counts.
 */
@injectable()
export class PracticeService {
  private readonly questions: QuestionSource;

  constructor(
    @inject(QUIZZES_TYPES.QuizRepo)
    private readonly quizRepository: QuizRepository,

    @inject(QUIZZES_TYPES.QuestionRepo)
    private readonly questionRepository: QuestionRepository,

    @inject(QUIZZES_TYPES.QuestionBankService)
    private readonly questionBankService: QuestionBankService,

    @inject(QUIZZES_TYPES.PracticeAttemptRepo)
    private readonly practiceAttemptRepo: PracticeAttemptRepository,

    @inject(USERS_TYPES.StudyQuizResultRepo)
    private readonly studyQuizResultRepo: StudyQuizResultRepository,

    @inject(USERS_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo: EnrollmentRepository,

    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,

    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,

    @inject(COURSES_TYPES.ContentLockService)
    private readonly contentLockService: ContentLockService,
  ) {
    const found = async (
      question: unknown,
      questionId: string,
    ): Promise<unknown> => {
      if (!question) {
        throw new NotFoundError(`Question with ID ${questionId} not found`);
      }
      return question;
    };
    this.questions = {
      getById: async id => found(await this.questionRepository.getById(id), id),
      getByIdWithoutExplanation: async id =>
        found(await this.questionRepository.getByIdWithoutExplanation(id), id),
    };
  }

  private async activeEnrollment(
    userId: string,
    courseId: string,
    versionId: string,
  ) {
    const enrollment = await this.enrollmentRepo.findEnrollment(
      userId,
      courseId,
      versionId,
    );
    if (!enrollment || enrollment.status === 'INACTIVE') {
      throw new ForbiddenError('You are not enrolled in this course version');
    }
    return enrollment;
  }

  /**
   * Starts a practice attempt. Checks, in order: active enrollment (any
   * role), the quiz placed on the server in this course version (404), its
   * lock (students), study mode allowed for it. A refusal stores nothing.
   */
  async start(
    userId: string,
    quizId: string,
    courseId: string,
    versionId: string,
  ): Promise<{
    practiceId: string;
    questionRenderViews: IQuestionRenderView[];
    details: QuizItem['details'];
  }> {
    await this.activeEnrollment(userId, courseId, versionId);

    const place = await locateItem(
      {itemRepo: this.itemRepo, courseRepo: this.courseRepo},
      quizId,
    );
    if (
      !place ||
      place.version._id?.toString() !== versionId ||
      place.version.courseId?.toString() !== courseId ||
      place.ref?.type !== ItemType.QUIZ
    ) {
      throw new NotFoundError(
        `Quiz ${quizId} not found in this course version`,
      );
    }

    // Staff are let through by the lock check itself.
    await this.contentLockService.assertOpenForUser(userId, quizId);

    const studyMode = resolveStudyMode(
      place.ref,
      place.section,
      place.module,
      place.version.courseMode,
    );
    if (!studyMode.allowed) {
      throw new StudyModeError(
        'STUDY_MODE_DISABLED',
        `The instructor has disabled study mode for this ${studyMode.source}.`,
        studyMode.source,
      );
    }

    const quiz = await this.quizRepository.getById(quizId);
    if (!quiz) throw new NotFoundError(`Quiz with ID ${quizId} not found`);

    const {questionDetails, questionRenderViews} = await drawQuizQuestions(
      quiz,
      {
        questionBankService: this.questionBankService,
        questionService: this.questions,
      },
    );

    const practiceId = await this.practiceAttemptRepo.create({
      userId: new ObjectId(userId),
      courseId: new ObjectId(courseId),
      courseVersionId: new ObjectId(versionId),
      quizId: new ObjectId(quizId),
      questionDetails,
      createdAt: new Date(),
    });

    const {questionRenderViews: views} = hideExplanationForStartAttempt({
      attemptId: practiceId,
      questionRenderViews,
    });
    return {practiceId, questionRenderViews: views, details: quiz.details};
  }

  /**
   * Grades a practice attempt and returns what the quiz's own settings show
   * after a submission. Submitted at most once: a repeat returns the first
   * result and stores nothing. 410 after 24 hours. The study result is
   * stored for students only.
   */
  async submit(
    userId: string,
    quizId: string,
    practiceId: string,
    answers: IQuestionAnswer[],
  ): Promise<Partial<IGradingResult>> {
    const attempt = await this.practiceAttemptRepo.findById(practiceId);
    // The TTL index removes an attempt some time after its 24 hours.
    if (!attempt) throw new PracticeExpiredError();
    if (
      attempt.userId.toString() !== userId ||
      attempt.quizId.toString() !== quizId
    ) {
      throw new NotFoundError('Practice attempt not found');
    }
    if (attempt.result) return attempt.result;
    if (
      Date.now() - new Date(attempt.createdAt).getTime() >
      PRACTICE_ATTEMPT_TTL_SECONDS * 1000
    ) {
      throw new PracticeExpiredError();
    }

    const quiz = await this.quizRepository.getById(quizId);
    if (!quiz) throw new NotFoundError(`Quiz with ID ${quizId} not found`);

    let grading = await gradeAnswers(
      quiz,
      attempt.questionDetails,
      answers ?? [],
      this.questions,
    );
    // Same response shape as a strict submit (AttemptService.submit), except
    // that nobody reviews practice: descriptive answers stay ungraded, and so
    // does a quiz with nothing else in it.
    grading = {
      ...grading,
      gradingStatus:
        grading.gradingStatus === 'PENDING' ? undefined : grading.gradingStatus,
      overallFeedback: grading.overallFeedback.map(each => ({
        ...each,
        questionId: new ObjectId(each.questionId),
        ...(each.status === 'PENDING'
          ? {answerFeedback: 'Written answers are not graded in practice.'}
          : {}),
      })),
    };
    const result = buildGradingResult(quiz, grading);

    const first = await this.practiceAttemptRepo.markSubmitted(
      practiceId,
      result,
    );
    if (!first) {
      // A concurrent submit of the same attempt got there first.
      return (
        (await this.practiceAttemptRepo.findById(practiceId))?.result ?? result
      );
    }

    const courseId = attempt.courseId.toString();
    const versionId = attempt.courseVersionId.toString();
    const enrollment = await this.enrollmentRepo.findEnrollment(
      userId,
      courseId,
      versionId,
    );
    if (enrollment?.role === 'STUDENT') {
      await this.studyQuizResultRepo.recordSubmission({
        userId,
        courseId,
        courseVersionId: versionId,
        quizId,
        score: grading.totalScore,
        maxScore: grading.totalMaxScore,
      });
    }
    return result;
  }
}

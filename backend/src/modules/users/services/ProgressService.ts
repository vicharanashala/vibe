import {Item, ItemsGroup} from '#courses/classes/transformers/Item.js';
import {COURSES_TYPES} from '#courses/types.js';
import {ContentLockService} from '#courses/services/ContentLockService.js';
import {BaseService} from '#root/shared/classes/BaseService.js';
import {ICourseRepository} from '#root/shared/database/interfaces/ICourseRepository.js';
import {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import {IUserRepository} from '#root/shared/database/interfaces/IUserRepository.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {
  ICourseVersion,
  IWatchTime,
  IProgress,
  ItemType,
  IVideoDetails,
  ICurrentProgressPath,
  IEnrollment,
  EnrollmentRole,
  resolveStrictMode,
} from '#root/shared/interfaces/models.js';
import { GLOBAL_TYPES } from '#root/types.js';
import { ProgressRepository } from '#shared/database/providers/mongo/repositories/ProgressRepository.js';
import { Progress } from '#users/classes/transformers/Progress.js';
import { USERS_TYPES } from '#users/types.js';
import { injectable, inject } from 'inversify';
import { ClientSession, ObjectId } from 'mongodb';
import {
  NotFoundError,
  BadRequestError,
  InternalServerError,
  ForbiddenError,
} from 'routing-controllers';
import { SubmissionRepository } from '#quizzes/repositories/providers/mongodb/SubmissionRepository.js';
import { QUIZZES_TYPES } from '#quizzes/types.js';
import { WatchTime } from '../classes/transformers/WatchTime.js';
import { ISettingRepository } from '#shared/index.js';
import {
  CompletedProgressResponse,
  GetLeaderboardResponse,
  LeaderboardNoAuthResponse,
} from '../classes/index.js';
import {
  QuizRepository,
  UserQuizMetricsRepository,
} from '#root/modules/quizzes/repositories/index.js';
import { EnrollmentRepository } from '#root/shared/index.js';
import { PROJECTS_TYPES } from '#root/modules/projects/types.js';
import { IProjectSubmissionRepository } from '#root/modules/projects/interfaces/IProjectSubmissionRepository.js';
import { FeedbackRepository } from '#root/modules/quizzes/repositories/providers/mongodb/FeedbackRepository.js';
import { GetCurrentProgressPathResponse } from '../classes/dtos/GetCurrentProgressPathResponse.js';
import { SETTING_TYPES } from '#root/modules/setting/types.js';
import { CourseSettingService } from '#root/modules/setting/index.js';
import { getContainer } from '#root/bootstrap/loadModules.js';
import { NOTIFICATIONS_TYPES } from '#root/modules/notifications/types.js';
import type { InviteService } from '#root/modules/notifications/services/InviteService.js';
import type { InviteRepository } from '#shared/database/providers/mongo/repositories/InviteRepository.js';
import {
  NoAuthLeaderboard,
  NoAuthLeaderboardCache,
  NoAuthLeaderboardRow,
} from './NoAuthLeaderboardCache.js';
import { isGuruSetuProgressCourse } from '#root/modules/users/constants.js';

// Public-leaderboard timestamps, e.g. "11/09/2026, 03:35:09 pm". One shared
// formatter: identical output to Date#toLocaleString with these options, but
// creating a formatter per call cost about a second per 20,000 dates.
const IST_DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

// Kept distinct from isGuruSetuProgressCourse: this is specifically about the
// Gurusetu FDP course's own linearProgressionEnabled=false setting (see the
// startItem usage below), not about which courses use the feedback-only
// progress formula. Does not need to extend to other Guru-Setu-progress
// courses that have linear progression enabled.
const GURU_SETU_COURSE_ID = '6981df886e100cfe04f9c4ad';
const GURU_SETU_VERSION_ID = '6981df886e100cfe04f9c4ae';

export interface LeaderboardEntry {
  userId: string;
  userName: string;
  completionPercentage: number;
  completedAt: Date | null;
  enrollmentDate: Date | null;
  weeklyItems: number;
  weeklyMinutes: number;
  daysToComplete: number | null;
  league: 'finishers' | 'active';
  rank: number;
}

// Progress (percent) at or above which the configured follow-up course is made
// available to the student. This is intentionally decoupled from course
// completion: the follow-up invite is offered once the student crosses this
// threshold, without requiring every item to be marked complete.
const FOLLOW_UP_INVITE_THRESHOLD = 98;

// Item types whose completion can be judged from watch timestamps alone, and so
// are the only ones the orphan recovery job will close. Mirrors the
// WATCH_TIME_REQUIRED_ITEMS set the live stop path validates against. QUIZ and
// PROJECT are excluded on purpose: their completion depends on a submission,
// which a background sweep must never fabricate.
const WATCH_TIME_RECOVERABLE_ITEMS = new Set<string>(['VIDEO', 'BLOG']);

@injectable()
class ProgressService extends BaseService {
  private getCourseSettingService(): CourseSettingService {
    return getContainer().get<CourseSettingService>(SETTING_TYPES.SettingRepo);
  }

  constructor(
    @inject(USERS_TYPES.ProgressRepo)
    private readonly progressRepository: ProgressRepository,

    @inject(QUIZZES_TYPES.SubmissionRepo)
    private readonly submissionRepository: SubmissionRepository,

    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,

    @inject(GLOBAL_TYPES.SettingRepo)
    private readonly settingsRepo: ISettingRepository,

    @inject(GLOBAL_TYPES.UserRepo)
    private readonly userRepo: IUserRepository,

    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,

    @inject(USERS_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo: EnrollmentRepository,

    @inject(QUIZZES_TYPES.UserQuizMetricsRepo)
    private userQuizMetricsRepository: UserQuizMetricsRepository,

    @inject(QUIZZES_TYPES.QuizRepo)
    private quizRepo: QuizRepository,

    @inject(PROJECTS_TYPES.projectSubmissionRepository)
    private projectSubmissionRepo: IProjectSubmissionRepository,

    @inject(QUIZZES_TYPES.FeedbackRepo)
    private feedbackRepository: FeedbackRepository,

    @inject(GLOBAL_TYPES.Database)
    private readonly database: MongoDatabase, // inject the database provider

    @inject(COURSES_TYPES.ContentLockService)
    private readonly contentLockService: ContentLockService,
  ) {
    super(database);
  }

  private isGuruSetu(courseId: string, versionId: string): boolean {
    return isGuruSetuProgressCourse(courseId, versionId);
  }

  /**
   * Guru Setu progress is "feedback forms submitted / feedback forms in the
   * version". Given the version's feedback form ids and the ids this user has
   * submitted, derive the numbers in memory. Both the per-user and the bulk
   * path funnel through here so there is a single formula.
   */
  private guruSetuProgressFrom(
    feedbackFormIds: string[],
    submittedFormIds: Set<string>,
  ): { percentCompleted: number; completedItemsCount: number; totalFeedbackItems: number } {
    const totalFeedbackItems = feedbackFormIds.length;

    if (totalFeedbackItems === 0) {
      return { percentCompleted: 0, completedItemsCount: 0, totalFeedbackItems: 0 };
    }

    const completedCount = feedbackFormIds.filter(id =>
      submittedFormIds.has(id),
    ).length;

    const percentCompleted = parseFloat(
      ((completedCount / totalFeedbackItems) * 100).toFixed(2),
    );

    return {
      percentCompleted,
      completedItemsCount: completedCount,
      totalFeedbackItems,
    };
  }

  public async calculateGuruSetuProgress(
    userId: string,
    courseVersionId: string,
  ): Promise<{ percentCompleted: number; completedItemsCount: number; totalFeedbackItems: number }> {
    const feedbackItems = await this.itemRepo.getFeedbackItems(courseVersionId);

    if (feedbackItems.length === 0) {
      return { percentCompleted: 0, completedItemsCount: 0, totalFeedbackItems: 0 };
    }

    const feedbackSubmissions = await this.feedbackRepository.getAllByUserAndVersionId(
      userId,
      courseVersionId,
    );

    return this.guruSetuProgressFrom(
      feedbackItems.map(item => item._id.toString()),
      new Set(feedbackSubmissions.map(s => s.feedbackFormId.toString())),
    );
  }

  /**
   * Initialize student progress tracking to the first item in the course.
   * Private helper method for the enrollment process.
   */

  private getFirstByOrder<T extends { order?: string }>(arr?: T[]): T | null {
    if (!arr?.length) return null;

    return arr.reduce((min, curr) => {
      if (!curr?.order) return min;
      if (!min?.order) return curr;
      return curr.order < min.order ? curr : min;
    });
  }

  private findModule(courseVersion, moduleId: string) {
    const module = courseVersion.modules.find(m => m.moduleId === moduleId);
    if (!module) {
      throw new NotFoundError(`Module not found: ${moduleId}`);
    }
    return module;
  }

  private findSection(module, sectionId: string) {
    const section = module.sections.find(
      s => s.sectionId.toString() === sectionId,
    );
    if (!section) {
      throw new NotFoundError(`Section not found: ${sectionId}`);
    }
    return section;
  }

  private async collectItemsFromGroups(
    itemsGroupIds: string[],
    session: ClientSession,
  ) {
    const itemGroups = await this.itemRepo.getItemGroupsByIds(
      itemsGroupIds,
      session,
    );

    const itemIds: string[] = [];
    const quizItemIds: string[] = [];

    for (const group of itemGroups) {
      for (const item of group.items || []) {
        itemIds.push(item._id.toString());
        if (item.type === 'QUIZ') {
          quizItemIds.push(item._id.toString());
        }
      }
    }

    return { itemIds, quizItemIds };
  }

  private async clearWatchTime(
    userId: string,
    itemIds: string[],
    session: ClientSession,
  ) {
    if (!itemIds.length) return 0;

    const { deletedCount } =
      await this.progressRepository.deleteUserWatchTimeByItemIds(
        userId,
        itemIds,
        session,
      );

    return deletedCount ?? 0;
  }

  async initializeProgress(
    userId: string,
    courseId: string,
    courseVersionId: string,
    courseVersion: ICourseVersion,
    cohortId?: string,
  ) {
    // 1. First module
    const firstModule = this.getFirstByOrder(courseVersion.modules);
    if (!firstModule) return null;

    // 2. First section
    const firstSection = this.getFirstByOrder(firstModule.sections);
    if (!firstSection) return null;

    // 3. Load items group
    const itemsGroup = await this.itemRepo.readItemsGroup(
      firstSection.itemsGroupId.toString(),
    );

    if (!itemsGroup?.items?.length) return null;
    // Remove hidden items from the progression path
    itemsGroup.items = itemsGroup.items.filter(i => i.isHidden !== true);
    // 4. First item
    const firstItem = this.getFirstByOrder(itemsGroup.items);
    if (!firstItem) return null;

    // 5. Create progress
    return new Progress(
      userId,
      courseId,
      courseVersionId,
      firstModule.moduleId.toString(),
      firstSection.sectionId.toString(),
      firstItem._id.toString(),
      undefined,
      cohortId
    );
  }
  //todo: initialise the first items again, remove restrictions on moving from one item to another for that user and being able to skip quiz as well(it isn't possible right now)

  private async initializeProgressToModule(
    userId: string,
    courseId: string,
    courseVersionId: string,
    courseVersion: ICourseVersion,
    moduleId: string,
    cohortId?: string,
  ) {
    const module = courseVersion.modules?.find(
      m => m.moduleId.toString() === moduleId,
    );

    if (!module) {
      throw new NotFoundError(
        'Module not found in the specified course version.',
      );
    }

    const firstSection = this.getFirstByOrder(module.sections);
    if (!firstSection) return null;

    const itemsGroup = await this.itemRepo.readItemsGroup(
      firstSection.itemsGroupId.toString(),
    );

    const firstItem = this.getFirstByOrder(itemsGroup?.items);
    if (!firstItem) return null;

    const next = await this.findNextNonBlankItem(
      courseVersion,
      module.moduleId.toString(),
      firstSection.sectionId.toString(),
      firstItem._id.toString(),
    );

    if (!next) return null;

    return new Progress(
      userId,
      courseId,
      courseVersionId,
      next.moduleId,
      next.sectionId,
      next.itemId,
      false,
      cohortId,
    );
  }

  private async initializeProgressToSection(
    userId: string,
    courseId: string,
    courseVersionId: string,
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    cohortId?: string
  ) {
    const module = courseVersion.modules?.find(
      m => m.moduleId.toString() === moduleId,
    );

    if (!module) {
      throw new NotFoundError(
        'Module not found in the specified course version.',
      );
    }

    const section = module.sections?.find(
      s => s.sectionId.toString() === sectionId,
    );

    if (!section) {
      throw new NotFoundError('Section not found in the specified module.');
    }

    const itemsGroup = await this.itemRepo.readItemsGroup(
      section.itemsGroupId.toString(),
    );

    const firstItem = this.getFirstByOrder(itemsGroup?.items);
    if (!firstItem) return null;

    const next = await this.findNextNonBlankItem(
      courseVersion,
      module.moduleId.toString(),
      section.sectionId.toString(),
      firstItem._id.toString(),
    );

    if (!next) return null;

    return new Progress(
      userId,
      courseId,
      courseVersionId,
      next.moduleId,
      next.sectionId,
      next.itemId,
      false,
      cohortId
    );
  }

  private async initializeProgressToItem(
    userId: string,
    courseId: string,
    courseVersionId: string,
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohortId?: string
  ) {
    const module = courseVersion.modules?.find(
      m => m.moduleId.toString() === moduleId,
    );

    if (!module) {
      throw new NotFoundError(
        'Module not found in the specified course version.',
      );
    }

    const section = module.sections?.find(
      s => s.sectionId.toString() === sectionId,
    );

    if (!section) {
      throw new NotFoundError('Section not found in the specified module.');
    }

    const itemsGroup = await this.itemRepo.readItemsGroup(
      section.itemsGroupId.toString(),
    );

    const itemExists = itemsGroup?.items?.some(
      i => i._id.toString() === itemId,
    );

    if (!itemExists) {
      throw new NotFoundError('Item not found in the specified section.');
    }

    const next = await this.findNextNonBlankItem(
      courseVersion,
      module.moduleId.toString(),
      section.sectionId.toString(),
      itemId,
    );

    if (!next) return null;

    return new Progress(
      userId,
      courseId,
      courseVersionId,
      next.moduleId,
      next.sectionId,
      next.itemId,
      false,
      cohortId
    );
  }

  // Resolve the user's enrollment for identity. The enrollment row's cohortId
  // may be null or differ from the client-sent cohortId; a strict cohort match
  // then misses an otherwise valid enrollment and surfaces as "enrollment not
  // found" (which breaks progress tracking and content access). We're
  // identifying the enrolled user here, not validating the cohort, so retry
  // cohort-agnostic before giving up (mirrors the gate fix in #1081).
  private async resolveEnrollment(
    userId: string | ObjectId,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
    session?: ClientSession,
  ): Promise<IEnrollment | null> {
    let enrollment = await this.enrollmentRepo.findEnrollment(
      userId,
      courseId,
      courseVersionId,
      cohortId,
      session,
    );
    if (!enrollment && cohortId) {
      enrollment = await this.enrollmentRepo.findEnrollment(
        userId,
        courseId,
        courseVersionId,
        undefined,
        session,
      );
    }
    return enrollment;
  }

  async updateEnrollmentProgressPercent(
    userId: string,
    courseId: string,
    courseVersionId: string,
    session?: ClientSession,
    isReset?: boolean,
    totalItemCount?: number,
    completedItemCount?: number,
    cohort?: string,
  ): Promise<void> {
    let enrollment = await this.resolveEnrollment(
      userId,
      courseId,
      courseVersionId,
      cohort,
      session,
    );

    if (!enrollment) {
      if (isReset) return;
      throw new NotFoundError('User has no enrollments');
    }

    let percentCompleted = 0;
    let totalCompletedItemsCount = 0;

    // Guru Setu Progress Override
    if (isGuruSetuProgressCourse(courseId, courseVersionId)) {
      const guruProgress = await this.calculateGuruSetuProgress(userId, courseVersionId);
      percentCompleted = guruProgress.percentCompleted;
      totalCompletedItemsCount = guruProgress.completedItemsCount;

      await this.enrollmentRepo.updateProgressPercentById(
        enrollment._id.toString(),
        percentCompleted,
        totalCompletedItemsCount,
        cohort,
        session,
      );
      return;
    }

    if (!isReset) {
      // const totalItems =
      //   totalItemCount ||
      //   (await this.itemRepo.CalculateTotalItemsCount(
      //     courseId,
      //     courseVersionId,
      //     session,
      //   ));

      // const completedItems =
      //   completedItemCount ||
      //   (await this.getUserProgressPercentageWithoutTotal(
      //     userId,
      //     courseId,
      //     courseVersionId,
      //     session,
      //   ));
      const [totalItems, completedItems] = await Promise.all([
        totalItemCount ??
        this.itemRepo.getTotalItemsCount(courseId, courseVersionId, session),
        completedItemCount ??
        this.getUserProgressPercentageWithoutTotal(
          userId,
          courseId,
          courseVersionId,
          cohort,
          session,
        ),
      ]);

      totalCompletedItemsCount = completedItemCount || completedItems;
      percentCompleted = this._calculateProgress(
        totalItems,
        totalCompletedItemsCount,
      );
    }

    await this.enrollmentRepo.updateProgressPercentById(
      enrollment._id.toString(),
      percentCompleted,
      isReset ? completedItemCount : totalCompletedItemsCount,
      cohort,
      session,
    );
  }

  async updateEnrollmentProgressPercentBulk(
    enrollments: any[], // pass the enrollments array directly
    courseId: string,
    versionId: string,
    totalItems: number,
    session?: ClientSession,
  ) {
    if (enrollments.length === 0) return null;

    // Guru Setu override: progress there is feedback-based rather than
    // item-count based. Fetch the version's feedback forms and every
    // submission ONCE, then derive each user's percentage in memory.
    //
    // This used to call calculateGuruSetuProgress per enrollment inside a
    // Promise.all. That re-ran a whole-version traversal (one query per
    // section, one per feedback form) for every enrolled user even though the
    // result is identical for all of them, so adding or deleting an item on
    // the FDP course outlived the request timeout.
    let guruSetuFormIds: string[] | null = null;
    let guruSetuSubmissionsByUser: Map<string, Set<string>> | null = null;

    if (this.isGuruSetu(courseId, versionId)) {
      const [feedbackItems, submissions] = await Promise.all([
        this.itemRepo.getFeedbackItems(versionId, session),
        this.feedbackRepository.getAllByVersionId(versionId, session),
      ]);

      guruSetuFormIds = feedbackItems.map(item => item._id.toString());
      guruSetuSubmissionsByUser = new Map();

      for (const submission of submissions) {
        const submissionUserId = submission.userId.toString();
        let submitted = guruSetuSubmissionsByUser.get(submissionUserId);
        if (!submitted) {
          submitted = new Set();
          guruSetuSubmissionsByUser.set(submissionUserId, submitted);
        }
        submitted.add(submission.feedbackFormId.toString());
      }
    }

    const bulkOps = enrollments.map(enrollment => {
      const userId = enrollment.userId?.toString();

      let percentCompleted = this._calculateProgress(
        totalItems,
        enrollment.completedItemsCount,
      );

      if (guruSetuFormIds) {
        percentCompleted = this.guruSetuProgressFrom(
          guruSetuFormIds,
          guruSetuSubmissionsByUser.get(userId) ?? new Set<string>(),
        ).percentCompleted;
      }

      return {
        updateOne: {
          filter: {
            userId: new ObjectId(userId),
            courseId: new ObjectId(courseId),
            courseVersionId: new ObjectId(versionId),
          },
          update: {
            $set: {
              percentCompleted,
              updatedAt: new Date(),
            },
          },
        },
      };
    });

    return this.enrollmentRepo.bulkUpdateEnrollments(bulkOps, session);
  }

  /**
   * Recomputes both completedItemsCount and percentCompleted for every
   * enrollment in a course version (used when strict-mode membership changes
   * so previously completed items removed from or restored to strict mode are
   * reflected immediately).
   */
  async recomputeStrictEnrollmentProgress(
    enrollments: any[],
    courseId: string,
    versionId: string,
    totalItems: number,
    session?: ClientSession,
  ) {
    if (enrollments.length === 0) return null;

    if (this.isGuruSetu(courseId, versionId)) {
      return this.updateEnrollmentProgressPercentBulk(
        enrollments,
        courseId,
        versionId,
        totalItems,
        session,
      );
    }

    const bulkOps = await Promise.all(
      enrollments.map(async enrollment => {
        const userId = enrollment.userId?.toString();
        const cohort = enrollment.cohortId?.toString();
        const completedItems = await this.progressRepository.getCompletedItems(
          userId,
          courseId,
          versionId,
          cohort,
          session,
        );
        const completedItemsCount = new Set(completedItems).size;
        const percentCompleted = Math.min(
          100,
          this._calculateProgress(totalItems, completedItemsCount),
        );

        return {
          updateOne: {
            filter: {
              _id: new ObjectId(enrollment._id),
            },
            update: {
              $set: {
                completedItemsCount,
                percentCompleted,
                updatedAt: new Date(),
              },
            },
          },
        };
      }),
    );

    return this.enrollmentRepo.bulkUpdateEnrollments(bulkOps, session);
  }

  // Helper to calculate progress based on completed items
  private _calculateProgress(
    totalItems: number,
    completedItems: number,
  ): number {
    if (!totalItems || totalItems === 0) return 0;
    return parseFloat((((completedItems ?? 0) / totalItems) * 100).toFixed(2));
  }

  private async verifyDetails(
    userId: string | ObjectId,
    courseId: string,
    courseVersionId: string,
  ): Promise<void> {
    const [user, course, courseVersion] = await Promise.all([
      this.userRepo.findById(userId),
      this.courseRepo.read(courseId),
      this.courseRepo.readVersion(courseVersionId),
    ]);

    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (!course) {
      throw new NotFoundError('Course not found');
    }

    if (!courseVersion || courseVersion.courseId.toString() !== courseId) {
      throw new NotFoundError(
        'Course version not found or does not belong to this course',
      );
    }
  }

  private async verifyProgress(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohort?: string,
  ): Promise<void> {
    const progress = await this.progressRepository.findProgress(
      userId,
      courseId,
      courseVersionId,
      cohort,
    );

    if (!progress) {
      throw new NotFoundError('Progress not found');
    }

    // Check if item is completed directly in db.
    const isItemCompleted = await this.progressRepository.isItemCompleted(
      userId,
      courseId,
      courseVersionId,
      itemId,
      cohort,
    );

    if (isItemCompleted) {
      return;
    }

    // if linear progression is not enabled then also continue
    const linearProgressionEnabled =
      await this.getCourseSettingService().isLinearProgressionEnabled(
        courseId,
        courseVersionId,
      );
    if (!linearProgressionEnabled) {
      return;
    }

    // Accept the same conditions readItem accepts. readItem returns early on
    // isItemAlreadyAttempted (ItemService.readItem) WITHOUT advancing the
    // pointer, so any item carrying an unfinished watchTime row leaves
    // currentItem behind. A strict triple-match here then rejected startItem
    // forever: the student could open the lesson but tracking never started,
    // so it could never be completed and no recovery sweep could rescue them
    // -- only a manual pointer edit. Falling back to "is the previous item
    // completed" mirrors readItem's own step 5 exactly, so this opens no new
    // bypass beyond what already governs access to the item.
    if (progress.currentItem.toString() !== itemId) {
      const courseVersion = await this.courseRepo.readVersion(courseVersionId);
      if (
        !(await this.isItemStrictModeEnabled(
          courseVersion,
          moduleId,
          sectionId,
          itemId,
        ))
      ) {
        return;
      }
      const previousItem = await this.getPreviousItemInSequence(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
      );
      const previousCompleted = previousItem
        ? await this.progressRepository.isItemCompleted(
            userId,
            courseId,
            courseVersionId,
            previousItem.itemId,
            cohort,
          )
        : true; // first item in sequence
      if (!previousCompleted) {
        throw new BadRequestError(
          'ModuleId, sectionId and itemId do not match current progress',
        );
      }
    }
  }

  /**
   * Check if an item is a blank quiz
   */
  private async isBlankQuiz(
    versionId: string,
    itemId: string,
  ): Promise<boolean> {
    try {
      const item = await this.itemRepo.readItem(versionId, itemId);

      if (!item || item.type !== 'QUIZ') {
        return false;
      }

      const quizItem = item as any;
      const isBlank =
        !quizItem.details?.questionBankRefs ||
        quizItem.details.questionBankRefs.length === 0;
      return isBlank;
    } catch (error) {
      return false;
    }
  }

  private async findNextNonBlankItem(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    maxDepth: number = 10,
    skippedBlankQuizIds: string[] = [],
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
    completed: boolean;
    skippedBlankQuizIds: string[];
  } | null> {
    if (maxDepth <= 0) {
      return null;
    }

    const isBlank = await this.isBlankQuiz(
      courseVersion._id.toString(),
      itemId,
    );

    if (!isBlank) {
      return {
        moduleId,
        sectionId,
        itemId,
        completed: false,
        skippedBlankQuizIds,
      };
    }

    skippedBlankQuizIds.push(itemId);

    const nextProgress = await this.getNextItemInSequence(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
    );

    if (!nextProgress) {
      return {
        moduleId,
        sectionId,
        itemId,
        completed: true,
        skippedBlankQuizIds,
      };
    }

    return await this.findNextNonBlankItem(
      courseVersion,
      nextProgress.moduleId,
      nextProgress.sectionId,
      nextProgress.itemId,
      maxDepth - 1,
      skippedBlankQuizIds,
    );
  }

  private async isItemStrictModeEnabled(
    courseVersion: ICourseVersion | null | undefined,
    moduleId: string,
    sectionId: string,
    itemId: string,
  ): Promise<boolean> {
    const mod = courseVersion?.modules?.find(
      m => m.moduleId?.toString() === moduleId,
    );
    const sec = mod?.sections?.find(s => s.sectionId?.toString() === sectionId);
    const itemsGroup =
      sec?.itemsGroupId && this.itemRepo?.readItemsGroup
        ? await this.itemRepo.readItemsGroup(sec.itemsGroupId.toString())
        : null;
    const ref = itemsGroup?.items?.find(i => i._id?.toString() === itemId);
    return resolveStrictMode(ref, sec, mod).enabled;
  }

  public async getNextItemInSequence(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
    completed: boolean;
  } | null> {
    const sortedModules = [...(courseVersion.modules ?? [])].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    const modIndex = sortedModules.findIndex(
      m => m.moduleId?.toString() === moduleId,
    );
    if (modIndex === -1) return null;

    const currentModule = sortedModules[modIndex];
    const sortedSections = [...(currentModule.sections ?? [])].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    const secIndex = sortedSections.findIndex(
      s => s.sectionId?.toString() === sectionId,
    );
    if (secIndex === -1) return null;

    const currentSection = sortedSections[secIndex];
    const currentGroup = currentSection.itemsGroupId
      ? await this.itemRepo.readItemsGroup(
          currentSection.itemsGroupId.toString(),
        )
      : null;
    const rawVisibleItems = [...(currentGroup?.items ?? [])]
      .filter((i: any) => !i.isHidden && !i.isDeleted)
      .sort((a, b) => (a.order || '').localeCompare(b.order || ''));
    const currentItemIndex = rawVisibleItems.findIndex(
      i => i._id?.toString() === itemId,
    );

    if (currentItemIndex !== -1) {
      for (let i = currentItemIndex + 1; i < rawVisibleItems.length; i++) {
        const candidate = rawVisibleItems[i];
        if (
          resolveStrictMode(candidate, currentSection, currentModule).enabled
        ) {
          return {
            moduleId,
            sectionId,
            itemId: candidate._id.toString(),
            completed: false,
          };
        }
      }
    }

    for (let mi = modIndex; mi < sortedModules.length; mi++) {
      const mod = sortedModules[mi];
      const secs =
        mi === modIndex
          ? sortedSections
          : [...(mod.sections ?? [])].sort((a, b) =>
              (a.order || '').localeCompare(b.order || ''),
            );
      const startSec = mi === modIndex ? secIndex + 1 : 0;
      for (let si = startSec; si < secs.length; si++) {
        const sec = secs[si];
        if (!sec.itemsGroupId) continue;
        const group = await this.itemRepo.readItemsGroup(
          sec.itemsGroupId.toString(),
        );
        const strictItems = [...(group?.items ?? [])]
          .filter(
            (i: any) =>
              !i.isHidden &&
              !i.isDeleted &&
              resolveStrictMode(i, sec, mod).enabled,
          )
          .sort((a, b) => (a.order || '').localeCompare(b.order || ''));
        if (strictItems.length > 0) {
          return {
            moduleId: mod.moduleId.toString(),
            sectionId: sec.sectionId.toString(),
            itemId: strictItems[0]._id.toString(),
            completed: false,
          };
        }
      }
    }

    return null;
  }

  public async getPreviousItemInSequence(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
  } | null> {
    const sortedModules = [...(courseVersion.modules ?? [])].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    const modIndex = sortedModules.findIndex(
      m => m.moduleId?.toString() === moduleId,
    );
    if (modIndex === -1) return null;

    const currentModule = sortedModules[modIndex];
    const sortedSections = [...(currentModule.sections ?? [])].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    if (sortedSections.length === 0) {
      return {moduleId, sectionId: '', itemId: ''};
    }

    const secIndex = sortedSections.findIndex(
      s => s.sectionId?.toString() === sectionId,
    );
    if (secIndex === -1) return null;

    const currentSection = sortedSections[secIndex];
    const currentGroup = currentSection.itemsGroupId
      ? await this.itemRepo.readItemsGroup(
          currentSection.itemsGroupId.toString(),
        )
      : null;
    const rawVisibleItems = [...(currentGroup?.items ?? [])]
      .filter((i: any) => !i.isHidden && !i.isDeleted)
      .sort((a, b) => (a.order || '').localeCompare(b.order || ''));
    const currentItemIndex = rawVisibleItems.findIndex(
      i => i._id?.toString() === itemId,
    );

    if (currentItemIndex > 0) {
      for (let i = currentItemIndex - 1; i >= 0; i--) {
        const candidate = rawVisibleItems[i];
        if (
          resolveStrictMode(candidate, currentSection, currentModule).enabled
        ) {
          return {
            moduleId,
            sectionId,
            itemId: candidate._id.toString(),
          };
        }
      }
    }

    let emptySectionFallback: {
      moduleId: string;
      sectionId: string;
      itemId: string;
    } | null = null;

    for (let mi = modIndex; mi >= 0; mi--) {
      const mod = sortedModules[mi];
      const secs =
        mi === modIndex
          ? sortedSections
          : [...(mod.sections ?? [])].sort((a, b) =>
              (a.order || '').localeCompare(b.order || ''),
            );
      const startSec = mi === modIndex ? secIndex - 1 : secs.length - 1;
      for (let si = startSec; si >= 0; si--) {
        const sec = secs[si];
        const group = sec.itemsGroupId
          ? await this.itemRepo.readItemsGroup(sec.itemsGroupId.toString())
          : null;
        const rawItems = group?.items ?? [];
        const strictItems = [...rawItems]
          .filter(
            (i: any) =>
              !i.isHidden &&
              !i.isDeleted &&
              resolveStrictMode(i, sec, mod).enabled,
          )
          .sort((a, b) => (a.order || '').localeCompare(b.order || ''));
        if (strictItems.length > 0) {
          return {
            moduleId: mod.moduleId.toString(),
            sectionId: sec.sectionId.toString(),
            itemId: strictItems[strictItems.length - 1]._id.toString(),
          };
        }
        if (
          !emptySectionFallback &&
          rawItems.length === 0 &&
          resolveStrictMode(undefined, sec, mod).enabled
        ) {
          emptySectionFallback = {
            moduleId: mod.moduleId.toString(),
            sectionId: sec.sectionId?.toString() || '',
            itemId: '',
          };
        }
      }
    }

    return emptySectionFallback;
  }

  public async getPreviousVideoItem(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
  } | null> {
    let currentModuleId = moduleId;
    let currentSectionId = sectionId;
    let currentItemId = itemId;

    while (true) {
      const prevItem = await this.getPreviousItemInSequence(
        courseVersion,
        currentModuleId,
        currentSectionId,
        currentItemId,
      );

      if (!prevItem) {
        return null;
      }

      const itemDetails = await this.itemRepo.readItem(
        courseVersion._id.toString(),
        prevItem.itemId,
      );

      if (itemDetails?.type === 'VIDEO') {
        return prevItem;
      }

      currentModuleId = prevItem.moduleId;
      currentSectionId = prevItem.sectionId;
      currentItemId = prevItem.itemId;
    }
  }

  private async getFirstItemInSequence(
    courseVersion: ICourseVersion,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
    completed: boolean;
  } | null> {
    const sortedModules = [...(courseVersion.modules ?? [])].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );

    for (const mod of sortedModules) {
      const sortedSections = [...(mod.sections ?? [])].sort((a, b) =>
        (a.order || '').localeCompare(b.order || ''),
      );
      for (const sec of sortedSections) {
        if (!sec.itemsGroupId) continue;
        const itemsGroup = await this.itemRepo.readItemsGroup(
          sec.itemsGroupId.toString(),
        );
        const strictItems = [...(itemsGroup?.items ?? [])]
          .filter(
            (i: any) =>
              !i.isHidden &&
              !i.isDeleted &&
              resolveStrictMode(i, sec, mod).enabled,
          )
          .sort((a, b) => (a.order || '').localeCompare(b.order || ''));
        if (strictItems.length > 0) {
          return {
            moduleId: mod.moduleId.toString(),
            sectionId: sec.sectionId.toString(),
            itemId: strictItems[0]._id.toString(),
            completed: false,
          };
        }
      }
    }

    return null;
  }

  private async findFirstIncompleteItemInSequence(
    courseVersion: ICourseVersion,
    completedItemsSet: Set<string>,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
    completed: boolean;
  } | null> {
    let cursor = await this.getFirstItemInSequence(courseVersion);
    let safetyCounter = 0;
    const MAX_ITERATIONS = 10000;

    while (cursor && safetyCounter < MAX_ITERATIONS) {
      if (!completedItemsSet.has(cursor.itemId)) {
        return cursor;
      }

      const next = await this.getNextItemInSequence(
        courseVersion,
        cursor.moduleId,
        cursor.sectionId,
        cursor.itemId,
      );

      if (!next) {
        return null;
      }

      cursor = {
        moduleId: next.moduleId,
        sectionId: next.sectionId,
        itemId: next.itemId,
        completed: false,
      };
      safetyCounter++;
    }

    return null;
  }

  public async determineNextAllowedItem(
    currentItemId: string,
    quizMetrics: any,
    enrollment: any,
  ): Promise<{ nextItemId?: string }> {
    try {
      if (quizMetrics?.remainingAttempts !== 0) {
        return {}; // No permission update needed
      }

      const itemsGroup =
        await this.itemRepo.findItemsGroupByItemId(currentItemId);
      if (!itemsGroup) {
        throw new NotFoundError('Item group not found for current item');
      }

      const items = itemsGroup.items || [];
      if (!Array.isArray(items) || items.length === 0) {
        throw new NotFoundError('No items found inside the item group');
      }

      const currentIndex = items.findIndex(
        item => item?._id?.toString() === currentItemId,
      );

      if (currentIndex === -1) {
        throw new NotFoundError(`Item not found in group: ${currentItemId}`);
      }

      const nextItem = items[currentIndex + 1];

      if (nextItem && nextItem?._id) {
        return { nextItemId: nextItem?._id?.toString() };
      }

      // No next item → check next section/module
      if (!itemsGroup || !itemsGroup._id) {
        throw new NotFoundError('Invalid itemsGroup: missing id');
      }

      const itemGroupId = itemsGroup?._id?.toString();
      const groupInfo = await this.courseRepo.getItemGroupInfo(itemGroupId);

      if (!groupInfo) {
        throw new NotFoundError(
          `Module/Section not found for itemGroupId: ${itemGroupId}`,
        );
      }

      const courseVersion = await this.courseRepo.readVersion(
        enrollment.versionId,
      );
      if (!courseVersion) {
        throw new NotFoundError('Invalid course version');
      }

      const { moduleId, sectionId } = groupInfo;
      if (!moduleId || !sectionId) {
        throw new NotFoundError(
          'Invalid course mapping: Module or Section missing',
        );
      }

      const nextItemDetails = await this.getNextItemInSequence(
        courseVersion,
        moduleId.toString(),
        sectionId.toString(),
        currentItemId,
      );

      if (nextItemDetails?.itemId) {
        return { nextItemId: nextItemDetails.itemId.toString() };
      }

      return {};
    } catch (error: any) {
      // Best-effort only: this method just *widens* the allowed set so a student
      // can move past an exhausted-attempt quiz. If the next item can't be
      // resolved — e.g. an orphaned itemsGroup whose section can't be
      // reverse-mapped (getItemGroupInfo -> null) — degrade to "no next item"
      // instead of throwing. A failed next-item lookup must never 404 the whole
      // course view (which surfaced to learners as "No items found").
      console.error('Error in next-item permission processing:', error);
      return {};
    }
  }
  private async findNextPlayableItem(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    completedItems: Set<string>,
    skippedBlankQuizIds: string[] = [],
    maxDepth = 20,
  ): Promise<{
    moduleId: string;
    sectionId: string;
    itemId: string;
    skippedBlankQuizIds: string[];
  } | null> {
    if (maxDepth <= 0) return null;

    // Skip already completed items
    if (completedItems.has(itemId)) {
      const next = await this.getNextItemInSequence(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
      );
      if (!next) return null;

      return this.findNextPlayableItem(
        courseVersion,
        next.moduleId,
        next.sectionId,
        next.itemId,
        completedItems,
        skippedBlankQuizIds,
        maxDepth - 1,
      );
    }

    const isBlank = await this.isBlankQuiz(
      courseVersion._id.toString(),
      itemId,
    );

    if (!isBlank) {
      return { moduleId, sectionId, itemId, skippedBlankQuizIds };
    }

    // Blank quiz → auto-skip
    skippedBlankQuizIds = [...skippedBlankQuizIds, itemId];

    const next = await this.getNextItemInSequence(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
    );

    if (!next) return null;

    return this.findNextPlayableItem(
      courseVersion,
      next.moduleId,
      next.sectionId,
      next.itemId,
      completedItems,
      skippedBlankQuizIds,
      maxDepth - 1,
    );
  }

  getUserMetricsForQuiz(userId: string, quizId: string, cohortId?: string) {
    return this._withTransaction(async session => {
      const metrics = await this.userQuizMetricsRepository.get(
        userId,
        quizId,
        cohortId,
        session,
      );
      if (!metrics) return;
      metrics._id = metrics?._id?.toString();
      metrics.quizId = metrics.quizId?.toString();
      if (Array.isArray(metrics.attempts)) {
        metrics.attempts = metrics.attempts.map(attempt => ({
          ...attempt,
          attemptId: attempt.attemptId?.toString(),
        }));
      }
      return metrics;
    });
  }

  private async getNewProgress(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    userId: string,
  ) {
    const completedItems = await this.progressRepository.getCompletedItems(
      userId,
      courseVersion.courseId.toString(),
      courseVersion._id.toString(),
    );

    const nextSequenceItem = await this.getNextItemInSequence(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
    );

    if (!nextSequenceItem) {
      // return {
      //   completed: true,
      //   completedAt: new Date(),
      //   currentModule: moduleId,
      //   currentSection: sectionId,
      //   currentItem: itemId,
      //   skippedBlankQuizIds: [],
      // };
      const initialProgress = await this.initializeProgress(
        userId,
        courseVersion.courseId.toString(),
        courseVersion._id.toString(),
        courseVersion,
      );

      return {
        completed: true,
        completedAt: new Date(),
        currentModule: initialProgress.currentModule,
        currentSection: initialProgress.currentSection,
        currentItem: initialProgress.currentItem,
        skippedBlankQuizIds: [],
      };
    }

    const nextNonBlankItem = await this.findNextNonBlankItem(
      courseVersion,
      nextSequenceItem.moduleId,
      nextSequenceItem.sectionId,
      nextSequenceItem.itemId,
    );

    if (!nextNonBlankItem) {
      // return {
      //   completed: true,
      //   completedAt: new Date(),
      //   currentModule: moduleId,
      //   currentSection: sectionId,
      //   currentItem: itemId,
      //   skippedBlankQuizIds: [],
      // };
      const initialProgress = await this.initializeProgress(
        userId,
        courseVersion.courseId.toString(),
        courseVersion._id.toString(),
        courseVersion,
      );

      return {
        completed: true,
        completedAt: new Date(),
        currentModule: initialProgress.currentModule,
        currentSection: initialProgress.currentSection,
        currentItem: initialProgress.currentItem,
        skippedBlankQuizIds: [],
      };
    }

    if (
      nextNonBlankItem.itemId &&
      completedItems.includes(nextNonBlankItem.itemId)
    ) {
      return null;
    }

    return {
      completed: nextNonBlankItem.completed,
      currentModule: nextNonBlankItem.moduleId,
      currentSection: nextNonBlankItem.sectionId,
      currentItem: nextNonBlankItem.itemId,
      skippedBlankQuizIds: nextNonBlankItem.skippedBlankQuizIds || [],
    };
  }

  private parseTimeToSeconds(timeStr: string) {
    const parts = timeStr.split(':').map(Number);

    if (parts.length === 3) {
      // HH:MM:SS
      const [hours, minutes, seconds] = parts;
      return hours * 3600 + minutes * 60 + seconds;
    }

    if (parts.length === 2) {
      // MM:SS
      const [minutes, seconds] = parts;
      return minutes * 60 + seconds;
    }

    throw new Error('Invalid time format');
  }

  private isValidWatchTime(watchTime: IWatchTime, item: Item) {
    // Basic sanity checks
    if (!watchTime.startTime || !watchTime.endTime || !item.details) {
      return false;
    }

    const watchStartTime = new Date(watchTime.startTime);
    const watchEndTime = new Date(watchTime.endTime);

    // Server-side measured duration in seconds
    const serverDuration =
      Math.abs(watchEndTime.getTime() - watchStartTime.getTime()) / 1000;

    // Buffer for latency/load (add 5 seconds to the server's measured time)
    // This assumes the user actually watched longer, but the server started late or ended early
    // Effectively, we are saying If the server saw 5s, maybe they actually watched 10s
    const adjustedDuration = serverDuration + 5;

    switch (item.type) {
      case 'VIDEO':
        const videoDetails = item.details as IVideoDetails;
        if (!videoDetails.startTime || !videoDetails.endTime) return false;

        // parse it to seconds through liabrary
        const videoEndTimeInSeconds = this.parseTimeToSeconds(
          videoDetails.endTime,
        );
        // parseInt(videoDetails.endTime.split(':')[0]) * 3600 +
        // parseInt(videoDetails.endTime.split(':')[1]) * 60 +
        // parseInt(videoDetails.endTime.split(':')[2]);
        const videoStartTimeInSeconds = this.parseTimeToSeconds(
          videoDetails.startTime,
        );
        // parseInt(videoDetails.startTime.split(':')[0]) * 3600 +
        // parseInt(videoDetails.startTime.split(':')[1]) * 60 +
        // parseInt(videoDetails.startTime.split(':')[2]);

        const totalVideoDuration =
          videoEndTimeInSeconds - videoStartTimeInSeconds;

        // Security Rule
        // - Must have watched at least 15% of the video
        // OR
        // - If the video is long, must have watched at least 30 seconds
        const minimumRequired = Math.min(totalVideoDuration * 0.15, 30);

        return adjustedDuration >= minimumRequired;

      case 'BLOG':
        // No minimum reading time for articles. Students can proceed to the
        // next lesson whenever they click Next, and the item is marked complete.
        return true;

      default:
        return true;
    }
  }

  async getUserProgress(
    userId: string | ObjectId,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
  ): Promise<Progress> {
    return this._withTransaction(async session => {
      // Verify if the user, course, and course version exist
      await this.verifyDetails(userId, courseId, courseVersionId);

      const progress = await this.progressRepository.findProgress(
        userId,
        courseId,
        courseVersionId,
        cohortId
      );

      if (progress?.completed === true) {
        const courseVersion =
          await this.courseRepo.readVersion(courseVersionId);

        const initialProgress = await this.initializeProgress(
          userId.toString(),
          courseId,
          courseVersionId,
          courseVersion,
        );

        progress.currentModule = initialProgress.currentModule;
        progress.currentSection = initialProgress.currentSection;
        progress.currentItem = initialProgress.currentItem;
      }

      // if (!progress) {
      //   throw new NotFoundError('Progress not found');
      // }

      return Object.assign(new Progress(), progress);
    });
  }

  async getCurrentProgressPath(
    userId: string,
    courseId: string,
    versionId: string,
    cohortId?: string,
  ): Promise<ICurrentProgressPath> {
    const progress = await this.progressRepository.findProgress(
      userId,
      courseId,
      versionId,
      cohortId
    );

    if (!progress) {
      return {
        module: null,
        section: null,
        item: null,
        message: 'No progress found',
      };
    }

    if (!progress.currentItem) {
      return {
        module: null,
        section: null,
        item: null,
        message: 'Progress not started',
      };
    }

    const { currentModule, currentSection, currentItem } = progress;

    try {
      const module = await this.courseRepo.getModulebyId(
        versionId,
        currentModule.toString(),
      );

      if (!module) {
        return {
          module: null,
          section: null,
          item: null,
          message: 'Module not found',
        };
      }

      const section = module.sections.find(
        s => s.sectionId.toString() === currentSection.toString(),
      );

      if (!section) {
        return {
          module: { id: module.moduleId.toString(), name: module.name },
          section: null,
          item: null,
          message: 'Section not found',
        };
      }

      // Get the actual item details
      const itemDetails = await this.itemRepo.readItem(
        versionId,
        currentItem.toString(),
      );

      return {
        module: { id: module.moduleId.toString(), name: module.name },
        section: { id: section.sectionId.toString(), name: section.name },
        item: {
          id: itemDetails?._id?.toString() || currentItem.toString(),
          name: itemDetails?.name || 'Unknown Item',
          type: itemDetails?.type || 'unknown',
        },
      };
    } catch (error) {
      return {
        module: null,
        section: null,
        item: null,
        message: 'Error occurred: ' + error.message,
      };
    }
  }

  async getUserProgressPercentage(
    userId: string | ObjectId,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
  ): Promise<CompletedProgressResponse> {
    return this._withTransaction(async session => {
      await this.verifyDetails(userId, courseId, courseVersionId);

      const progress = await this.progressRepository.findProgress(
        userId,
        courseId,
        courseVersionId,
        cohortId,
        session,
      );

      const totalItems = await this.itemRepo.getTotalItemsCount(
        courseId,
        courseVersionId,
        session,
      );

      const completedItemsArray =
        await this.progressRepository.getCompletedItems(
          userId.toString(),
          courseId,
          courseVersionId,
          cohortId,
          session,
        );

      const enrollment = await this.resolveEnrollment(
        userId,
        courseId,
        courseVersionId,
        cohortId,
        session,
      );

      if (!progress) {
        throw new NotFoundError('Progress not found');
      }

      if (!enrollment) {
        throw new NotFoundError('Enrollment not found');
      }

      const completedItemsSet = new Set(completedItemsArray);

      return {
        completed: progress.completed,
        percentCompleted: Math.min(100, enrollment.percentCompleted ?? 0),
        totalItems,
        completedItems: completedItemsSet.size,
      };
    });
  }

  async getUserProgressPercentageWithoutTotal(
    userId: string | ObjectId,
    courseId: string,
    courseVersionId: string,
    cohort?: string,
    existingSession?: ClientSession,
  ): Promise<number> {
    const run = async (session?: ClientSession): Promise<number> => {
      // 🔥 Parallelize independent work

      await this.verifyDetails(userId, courseId, courseVersionId);

      const enrollment = await this.resolveEnrollment(
        userId,
        courseId,
        courseVersionId,
        cohort,
        existingSession,
      );
      if (!enrollment) {
        throw new NotFoundError('Enrollment not found');
      }
      return enrollment.completedItemsCount;
    };

    return this._withTransaction(async session => {
      const completedItemsArray =
        await this.progressRepository.getCompletedItems(
          userId.toString(),
          courseId,
          courseVersionId,
          cohort,
          session,
        );

      return new Set(completedItemsArray).size;
    });
  }

  async startItem(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohortId?: string,
  ): Promise<string> {
    await this.contentLockService.assertOpenForUser(userId, itemId);
    await this.assertNoRewatchPending(userId, itemId, cohortId);

    // Guru Setu Progress Override
    if (isGuruSetuProgressCourse(courseId, courseVersionId)) {
      await this.updateEnrollmentProgressPercent(userId, courseId, courseVersionId, undefined, false, undefined, undefined, cohortId);
    }

    // console.log(`Starting item tracking for user ${userId}, course ${courseId}, version ${courseVersionId}, item ${itemId}, cohort ${cohortId}`);
    return this._withTransaction(async session => {

      const versionStatus = await this.courseRepo.getCourseVersionStatus(courseVersionId);

      if (versionStatus === "archived") {
        throw new ForbiddenError("This course version is inactive, you can't start item");
      }
      // Check if item is already completed before creating watchTime
      const isItemCompleted = await this.progressRepository.isItemCompleted(
        userId,
        courseId,
        courseVersionId,
        itemId,
        cohortId,
        session,
      );

      const requiredRewatch =
        isItemCompleted &&
        (await this.isRequiredRewatch(
          userId,
          courseId,
          courseVersionId,
          itemId,
          cohortId,
        ));

      if (isItemCompleted && !requiredRewatch) {
        // Item is already completed, skip watchTime creation and return existing watchTime or null
        const existingWatchTime = await this.progressRepository.getWatchTime(
          userId,
          itemId,
          courseId,
          courseVersionId,
          cohortId,
          session,
        );

        console.log("Existing item found ->", existingWatchTime)
        return '';
      }

      // 🔥 Parallelize independent verifications
      await Promise.all([
        this.verifyDetails(userId, courseId, courseVersionId),
        this.verifyProgress(
          userId,
          courseId,
          courseVersionId,
          moduleId,
          sectionId,
          itemId,
          cohortId,
        ),
      ]);

      // 🔒 Write happens AFTER validations
      const result = await this.progressRepository.startItemTracking(
        userId,
        courseId,
        courseVersionId,
        itemId,
        cohortId,
        session,
      );

      const [linearProgressionEnabled, courseVersion] = await Promise.all([
        this.getCourseSettingService().isLinearProgressionEnabled(
          courseId,
          courseVersionId,
        ),
        this.courseRepo.readVersion(courseVersionId),
      ]);
      const strictEnabled = await this.isItemStrictModeEnabled(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
      );
      if (
        strictEnabled &&
        !linearProgressionEnabled &&
        (courseId?.toString() !== GURU_SETU_COURSE_ID ||
          courseVersionId?.toString() !== GURU_SETU_VERSION_ID)
      ) {
        const newProgress: Partial<IProgress> = {
          completed: isItemCompleted,
          currentModule: moduleId,
          currentSection: sectionId,
          currentItem: itemId,
          ...(cohortId ? { cohortId: new ObjectId(cohortId) } : {}),
        };

        await this.progressRepository.updateProgress(
          userId,
          courseId,
          courseVersionId,
          newProgress,
          cohortId
        );
      } else if (strictEnabled && !linearProgressionEnabled) {
        const newProgress: Partial<IProgress> = {
          completed: isItemCompleted,
          currentModule: moduleId,
          currentSection: sectionId,
          currentItem: itemId,
          ...(cohortId ? { cohortId: new ObjectId(cohortId) } : {}),
        };

        await this.progressRepository.updateProgress(
          userId,
          courseId,
          courseVersionId,
          newProgress,
          cohortId
        );
      }

      return result;
    });
  }

  // async stopIte(
  //   userId: string,
  //   courseId: string,
  //   courseVersionId: string,
  //   itemId: string,
  //   sectionId: string,
  //   moduleId: string,
  //   watchItemId: string,
  //   attemptId?: string,
  //   isSkipped?: boolean,
  //   seekForwardEnabled?: boolean,
  // ): Promise<void> {
  //   /* ----------------------------------------------------
  //      1. READ-ONLY PRE-VALIDATION (NO TRANSACTION)
  //   ---------------------------------------------------- */

  //   const [user, course, courseVersion, linearProgressionEnabled, progress] = await Promise.all([
  //     this.userRepo.findById(userId),
  //     this.courseRepo.read(courseId),
  //     this.courseRepo.readVersion(courseVersionId),
  //     this.settingsRepo.isLinearProgressionEnabled(courseId, courseVersionId),
  //     this.progressRepository.findProgress(userId, courseId, courseVersionId),
  //   ]);

  //   console.log("Linear progression setting in stopItem:", linearProgressionEnabled)

  //   if (!user) throw new NotFoundError('User not found');
  //   if (!course) throw new NotFoundError('Course not found');
  //   if (!courseVersion || courseVersion.courseId.toString() !== courseId) {
  //     throw new NotFoundError('Invalid course version');
  //   }

  //   // Check if item is already completed before stopping watchTime
  //   const isItemCompleted = await this.progressRepository.isItemCompleted(
  //     userId,
  //     courseId,
  //     courseVersionId,
  //     itemId,
  //   );

  //   if (!progress) throw new NotFoundError('Progress not found');

  //   const item = await this.itemRepo.readItem(courseVersionId, itemId);
  //   if (!item) throw new NotFoundError('Item not found');

  //   /* ----------------------------------------------------
  //      2. ITEM-TYPE VALIDATIONS (NO TRANSACTION)
  //   ---------------------------------------------------- */

  //   let isQuizFailed = false;
  //   if (item.type === 'QUIZ' && !isSkipped) {
  //     const submittedQuiz = await this.submissionRepository.get(
  //       itemId,
  //       userId,
  //       attemptId,
  //     );
  //     if (!submittedQuiz) throw new BadRequestError('Quiz not submitted');
  //     if (submittedQuiz.gradingResult.gradingStatus !== 'PASSED') {
  //       isQuizFailed = true;
  //     }
  //   }

  //   if (
  //     (progress.currentModule.toString() !== moduleId ||
  //       progress.currentSection.toString() !== sectionId ||
  //       progress.currentItem.toString() !== itemId) && linearProgressionEnabled
  //   ) {
  //     if (item.type !== 'QUIZ' && !isItemCompleted) {
  //       throw new BadRequestError('Progress mismatch');
  //     }
  //   }

  //   if (item.type === 'PROJECT') {
  //     const projectSubmission = await this.projectSubmissionRepo.getByUser(
  //       userId,
  //       courseVersionId,
  //       courseId,
  //     );
  //     if (
  //       !projectSubmission ||
  //       projectSubmission.projectId.toString() !== itemId
  //     ) {
  //       throw new BadRequestError('Project not submitted');
  //     }
  //   }

  //   /* ----------------------------------------------------
  //      3. TRANSACTION (SHORT & CRITICAL ONLY)
  //   ---------------------------------------------------- */

  //   let completedItemsSet!: Set<string>;
  //   let newProgress!: any;

  //   await this._withTransaction(async session => {
  //     let stoppedWatchTime = null;
  //     // Only stop tracking (set endTime) for non-quiz items or when we're certain it should be marked as completed
  //     // For quizzes, endTime should only be set when they are actually submitted and graded
  //     if (!isQuizFailed && (item.type !== 'QUIZ')) {
  //       stoppedWatchTime = await this.progressRepository.stopItemTracking(
  //         watchItemId,
  //         session,
  //       );

  //       if (!stoppedWatchTime) {
  //         throw new NotFoundError('Watch item not found');
  //       }

  //       if (
  //         stoppedWatchTime &&
  //         (item.type === 'VIDEO' || item.type === 'BLOG') &&
  //         !seekForwardEnabled
  //       ) {
  //         if (!this.isValidWatchTime(stoppedWatchTime, item)) {
  //           throw new BadRequestError('Invalid watch time');
  //         }
  //       }
  //     }

  //     // Get completed items (needed for both passed and failed quizzes)
  //     const completedItemsArray =
  //       await this.progressRepository.getCompletedItems(
  //         userId,
  //         courseId,
  //         courseVersionId,
  //         session,
  //       );

  //     completedItemsSet = new Set(completedItemsArray.map(id => id.toString()));

  //     if (isQuizFailed) {
  //       const previousVideoItem = await this.getPreviousVideoItem(
  //         courseVersion,
  //         moduleId,
  //         sectionId,
  //         itemId,
  //       );

  //       if (!previousVideoItem) {
  //         throw new BadRequestError(
  //           'Quiz failed and no previous video found to review',
  //         );
  //       }

  //       newProgress = {
  //         completed: false,
  //         currentModule: previousVideoItem.moduleId,
  //         currentSection: previousVideoItem.sectionId,
  //         currentItem: previousVideoItem.itemId,
  //         skippedBlankQuizIds: [],
  //       };

  //       await this.progressRepository.updateProgress(
  //         userId,
  //         courseId,
  //         courseVersionId,
  //         newProgress,
  //         session,
  //       );
  //     } else {
  //       completedItemsSet.add(itemId);

  //       // Find next item
  //       const nextItem = await this.findNextPlayableItem(
  //         courseVersion,
  //         moduleId,
  //         sectionId,
  //         itemId,
  //         completedItemsSet,
  //       );


  //       if (nextItem) {
  //         newProgress = {
  //           completed: false,
  //           currentModule: nextItem.moduleId,
  //           currentSection: nextItem.sectionId,
  //           currentItem: nextItem.itemId,
  //           skippedBlankQuizIds: nextItem.skippedBlankQuizIds || [],
  //         };
  //       } else {
  //         // Course completed → reset to first item
  //         const initialProgress = await this.initializeProgress(
  //           userId,
  //           courseId,
  //           courseVersionId,
  //           courseVersion,
  //         );

  //         newProgress = {
  //           completed: true,
  //           completedAt: new Date(),
  //           currentModule: initialProgress.currentModule,
  //           currentSection: initialProgress.currentSection,
  //           currentItem: initialProgress.currentItem,
  //           skippedBlankQuizIds: [],
  //         };
  //       }

  //       for (const blankQuizId of newProgress.skippedBlankQuizIds) {
  //         await this.progressRepository.startItemTracking(
  //           userId,
  //           courseId,
  //           courseVersionId,
  //           blankQuizId,
  //           session,
  //         );

  //         const wt = await this.progressRepository.getWatchTime(
  //           userId,
  //           blankQuizId,
  //           courseId,
  //           courseVersionId,
  //           session,
  //         );

  //         if (wt?.length) {
  //           await this.progressRepository.stopItemTracking(
  //             wt[0]._id.toString(),
  //             session,
  //           );
  //         }
  //       }

  //       await this.progressRepository.updateProgress(
  //         userId,
  //         courseId,
  //         courseVersionId,
  //         newProgress,
  //         session,
  //       );
  //     }
  //   });

  //   /* ----------------------------------------------------
  //      4. DERIVED DATA UPDATE (NO TRANSACTION)
  //   ---------------------------------------------------- */

  //   const enrollment = await this.enrollmentRepo.findEnrollment(
  //     userId,
  //     courseId,
  //     courseVersionId,
  //   );
  //   if (!enrollment) return;

  //   const totalItems =
  //     courseVersion.totalItems ??
  //     (await this.itemRepo.CalculateTotalItemsCount(courseId, courseVersionId));

  //   const rawPercent =
  //     totalItems > 0 ? (completedItemsSet.size / totalItems) * 100 : 0;

  //   const percentCompleted = Math.min(
  //     100,
  //     parseFloat(rawPercent.toFixed(2)),
  //   );

  //   await this.enrollmentRepo.updateProgressPercentById(
  //     enrollment._id.toString(),
  //     percentCompleted,
  //     undefined,
  //     completedItemsSet.size,
  //   );

  //   if (percentCompleted > 99) {
  //     await this.recalculateStudentProgress(userId, courseId, courseVersionId);
  //   }
  // }

  public async validateItemAccess(
    progress: IProgress,
    courseVersion: any,
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohortId?: string,
  ): Promise<void> {
    await this.validateProgressPositionOrPreviousCompleted(
      progress,
      courseVersion,
      userId,
      courseId,
      courseVersionId,
      moduleId,
      sectionId,
      itemId,
      cohortId,
    );
  }
  
  /**
   * Why a lesson may be skipped, decided from server-side records:
   * - QUIZ_SKIPPED: the latest attempt was recorded as skipped
   * - OPTIONAL: the item is marked optional
   * - NO_ATTEMPTS_LEFT: handled as an ordinary quiz stop, so it still needs a
   *   submission (the count drops when an attempt starts, not when it ends)
   * Any other skip is refused.
   */
  private async resolveSkipReason(
    item: Item,
    userId: string,
    itemId: string,
    attemptId?: string,
    cohortId?: string,
  ): Promise<{
    reason: 'QUIZ_SKIPPED' | 'OPTIONAL' | 'NO_ATTEMPTS_LEFT';
    attemptId?: string;
  }> {
    const metrics =
      item.type === 'QUIZ'
        ? await this.userQuizMetricsRepository.get(userId, itemId, cohortId)
        : null;

    if (
      metrics?.latestAttemptStatus === 'SKIPPED' &&
      (!attemptId || metrics.latestAttemptId?.toString() === attemptId)
    ) {
      return {reason: 'QUIZ_SKIPPED', attemptId};
    }

    if (item.isOptional === true) return {reason: 'OPTIONAL', attemptId};

    // -1 means unlimited attempts, so only 0 is "used up".
    // The client may not know its attempt after a reload; use the latest one.
    const lastAttemptId = attemptId ?? metrics?.latestAttemptId?.toString();
    if (metrics?.remainingAttempts === 0 && lastAttemptId) {
      return {reason: 'NO_ATTEMPTS_LEFT', attemptId: lastAttemptId};
    }

    throw new BadRequestError('This lesson cannot be skipped');
  }

  private async validateProgressPositionOrPreviousCompleted(
    progress: IProgress,
    courseVersion: any,
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohortId?: string,
  ): Promise<void> {
    const isExactCurrentItem =
      progress.currentModule?.toString() === moduleId &&
      progress.currentSection?.toString() === sectionId &&
      progress.currentItem?.toString() === itemId;

    if (isExactCurrentItem) {
      return;
    }

    const previousItem = await this.getPreviousItemInSequence(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
    );

    /**
     * If there is no previous item, this is the first item in sequence.
     * Only allow if it is the actual current item.
     */
    if (!previousItem) {
      throw new ForbiddenError(
        'You are not allowed to stop this item because progress is out of sequence',
      );
    }

    const isPreviousCompleted = await this.progressRepository.isItemCompleted(
      userId,
      courseId,
      courseVersionId,
      previousItem.itemId,
      cohortId,
    );

    if (!isPreviousCompleted) {
      throw new ForbiddenError(
        'Previous item must be completed before stopping this item',
      );
    }
  }

  private async resolveQuizProgressOutcome(
    userId: string,
    itemId: string,
    attemptId: string | undefined,
    cohortId: string | undefined,
    courseVersion: any,
    moduleId: string,
    sectionId: string,
    currentItemId: string,
    defaultProgress: Partial<IProgress>,
  ): Promise<{
    newProgress: Partial<IProgress>;
    shouldCountCurrentItemAsCompleted: boolean;
  }> {
    const submittedQuiz = await this.submissionRepository.get(
      itemId,
      userId,
      attemptId,
      cohortId,
    );

    if (!submittedQuiz) {
      throw new BadRequestError('Quiz not submitted');
    }

    const isQuizPassed =
      submittedQuiz.gradingResult?.gradingStatus === 'PASSED';

    if (isQuizPassed) {
      return {
        newProgress: defaultProgress,
        shouldCountCurrentItemAsCompleted: true,
      };
    }

    const quizMetrics = await this.getUserMetricsForQuiz(
      userId,
      itemId,
      cohortId,
    );

    const attemptsExhausted =
      !!quizMetrics && quizMetrics.remainingAttempts === 0;

    /**
     * If attempts exhausted:
     * keep forward progress
     *
     * Else:
     * move user back to previous video for retry flow
     */
    if (attemptsExhausted) {
      return {
        newProgress: defaultProgress,
        shouldCountCurrentItemAsCompleted: false,
      };
    }

    const previousVideoItem = await this.getPreviousVideoItem(
      courseVersion,
      moduleId,
      sectionId,
      currentItemId,
    );

    if (!previousVideoItem) {
      throw new BadRequestError(
        'Quiz failed and no previous video found to review',
      );
    }

    return {
      newProgress: {
        completed: false,
        currentModule: previousVideoItem.moduleId,
        currentSection: previousVideoItem.sectionId,
        currentItem: previousVideoItem.itemId,
        ...(cohortId ? { cohortId: new ObjectId(cohortId) } : {}),
      },
      shouldCountCurrentItemAsCompleted: false,
    };
  }

  /**
   * In a linear course, failing a quiz (with attempts left) sends the student
   * back to the video before it. That video is already complete, so it is
   * normally neither tracked nor able to move the student on. While it is the
   * student's current item it is a required rewatch: it is tracked again,
   * and finishing it moves them back to the quiz.
   */
  private isRewatchOfCurrentVideo(
    progress: IProgress | null,
    item: {type?: string} | null,
    linearProgressionEnabled: boolean,
    itemId: string,
  ): boolean {
    return (
      linearProgressionEnabled &&
      !!progress &&
      !progress.completed &&
      item?.type === 'VIDEO' &&
      progress.currentItem?.toString() === itemId
    );
  }

  private async isRequiredRewatch(
    userId: string,
    courseId: string,
    courseVersionId: string,
    itemId: string,
    cohortId?: string,
  ): Promise<boolean> {
    const [progress, item, linearProgressionEnabled] = await Promise.all([
      this.progressRepository.findProgress(
        userId,
        courseId,
        courseVersionId,
        cohortId,
      ),
      this.itemRepo.readItemById(itemId),
      this.getCourseSettingService().isLinearProgressionEnabled(
        courseId,
        courseVersionId,
      ),
    ]);
    return this.isRewatchOfCurrentVideo(
      progress,
      item,
      linearProgressionEnabled,
      itemId,
    );
  }

  /**
   * Closes the rewatch's watch time, checks enough of the video was watched,
   * and moves the student back to the quiz. Completion and percentage are
   * unchanged: the video was already counted.
   */
  private async finishRewatch(
    progress: IProgress,
    courseVersion: ICourseVersion,
    item: Item,
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    watchItemId: string,
    cohortId?: string,
  ): Promise<void> {
    await this.contentLockService.assertOpenForUser(userId, itemId);

    await this._withTransaction(async session => {
      const stoppedWatchTime =
        await this.progressRepository.stopItemTrackingForItem(
          watchItemId,
          userId,
          courseId,
          courseVersionId,
          itemId,
          cohortId,
          session,
        );
      if (!stoppedWatchTime) {
        throw new BadRequestError(
          'Your progress on this lesson was not saved. Please reload the page and play it again.',
        );
      }
      this.validateWatchTime(item, stoppedWatchTime);

      const followingItem = await this.getNextItemInSequence(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
      );
      if (!followingItem) return;

      // Lessons between the video and the quiz are already completed. A
      // completed lesson can't be finished again, so stopping at one would
      // strand the student before the quiz. A quiz only completes once
      // passed, so this lands on the one still to pass.
      let nextItem = followingItem;
      while (
        await this.progressRepository.isItemCompleted(
          userId,
          courseId,
          courseVersionId,
          nextItem.itemId,
          cohortId,
          session,
        )
      ) {
        const after = await this.getNextItemInSequence(
          courseVersion,
          nextItem.moduleId,
          nextItem.sectionId,
          nextItem.itemId,
        );
        if (!after) {
          nextItem = followingItem;
          break;
        }
        nextItem = after;
      }

      await this.progressRepository.updateProgress(
        userId,
        courseId,
        courseVersionId,
        {
          currentModule: nextItem.moduleId,
          currentSection: nextItem.sectionId,
          currentItem: nextItem.itemId,
          ...(cohortId ? {cohortId: new ObjectId(cohortId)} : {}),
        },
        cohortId,
        session,
      );
    });
  }

  /**
   * Refuses to start a quiz while the student still has to rewatch the video
   * before it (see isRewatchOfCurrentVideo). Applies to students in linear
   * courses only.
   */
  async assertNoRewatchPending(
    userId: string,
    quizId: string,
    cohortId?: string,
  ): Promise<void> {
    const group = await this.itemRepo.findItemsGroupByItemId(quizId);
    const ref = group?.items?.find(i => i._id?.toString() === quizId);
    if (!group || !ref || ref.type !== 'QUIZ') return;

    const place = await this.courseRepo.getItemGroupInfo(group._id);
    if (!place) return;
    const courseVersionId = place.courseVersionId.toString();
    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) return;
    const courseId = courseVersion.courseId.toString();

    const progress = await this.progressRepository.findProgress(
      userId,
      courseId,
      courseVersionId,
      cohortId,
    );
    if (!progress || progress.completed) return;

    const previousVideo = await this.getPreviousVideoItem(
      courseVersion,
      place.moduleId.toString(),
      place.sectionId.toString(),
      quizId,
    );
    if (!previousVideo) return;
    if (progress.currentItem?.toString() !== previousVideo.itemId.toString()) {
      return;
    }

    // Not yet completed means the student hasn't watched it the first time;
    // the usual order checks refuse that case.
    const videoCompleted = await this.progressRepository.isItemCompleted(
      userId,
      courseId,
      courseVersionId,
      previousVideo.itemId.toString(),
      cohortId,
    );
    if (!videoCompleted) return;

    // Last, so an ordinary attempt never needs the course settings.
    const linearProgressionEnabled =
      await this.getCourseSettingService().isLinearProgressionEnabled(
        courseId,
        courseVersionId,
      );
    if (!linearProgressionEnabled) return;

    const video = await this.itemRepo.readItemById(
      previousVideo.itemId.toString(),
    );
    throw new BadRequestError(
      `Watch "${video?.name ?? 'the previous video'}" again before retaking this quiz.`,
    );
  }

  async stopItem(
    userId: string,
    courseId: string,
    courseVersionId: string,
    itemId: string,
    sectionId: string,
    moduleId: string,
    watchItemId: string,
    attemptId?: string,
    isSkipped?: boolean,
    seekForwardEnabled?: boolean,
    nextItemId?: string,
    cohortId?: string,
  ): Promise<void> {
    const [courseVersion, progress, item, linearProgressionEnabled] =
      await Promise.all([
        this.courseRepo.readVersion(courseVersionId),
        this.progressRepository.findProgress(
          userId,
          courseId,
          courseVersionId,
          cohortId,
        ),
        this.itemRepo.readItemById(itemId),
        this.getCourseSettingService().isLinearProgressionEnabled(
          courseId,
          courseVersionId,
        ),
      ]);

    if (!courseVersion || courseVersion.courseId.toString() !== courseId) {
      throw new NotFoundError('Invalid course version');
    }

    if (!progress) {
      throw new NotFoundError('Progress not found');
    }

    if (!item) {
      throw new NotFoundError('Item not found');
    }

    /**
     * Idempotency guard: if the frontend retries this call (e.g. because a
     * slow/truncated response on the first attempt looked like a failure),
     * and this item is already marked complete, treat it as a safe no-op
     * instead of re-running the transaction - which would otherwise throw
     * on the watch-time record already being closed out, confusing a
     * successful retry into an error.
     */
    if (
      await this.progressRepository.isItemCompleted(
        userId,
        courseId,
        courseVersionId,
        itemId,
        cohortId,
      )
    ) {
      if (
        !isSkipped &&
        this.isRewatchOfCurrentVideo(
          progress,
          item,
          linearProgressionEnabled,
          itemId,
        )
      ) {
        await this.finishRewatch(
          progress,
          courseVersion,
          item,
          userId,
          courseId,
          courseVersionId,
          moduleId,
          sectionId,
          itemId,
          watchItemId,
          cohortId,
        );
      }
      return;
    }

    const versionStatus = await this.courseRepo.getCourseVersionStatus(
      courseVersionId,
    );

    if (versionStatus === 'archived') {
      throw new ForbiddenError(
        "This course version is inactive, you can't stop item",
      );
    }

    // Items removed from strict mode must not count towards strict progress
    // or advance/overwrite the strict-mode progress cursor.
    if (
      !(await this.isItemStrictModeEnabled(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
      ))
    ) {
      if (!isSkipped && watchItemId) {
        await this.progressRepository.stopItemTrackingForItem(
          watchItemId,
          userId,
          courseId,
          courseVersionId,
          itemId,
          cohortId,
        );
      }
      return;
    }

    // A video locked mid-watch doesn't complete. Finishing a quiz that was
    // already submitted is the exception: an attempt started before the lock
    // may finish, and the production app stops the lesson after submitting.
    const finishingSubmittedQuiz =
      item.type === 'QUIZ' &&
      !!attemptId &&
      !!(await this.submissionRepository.get(itemId, userId, attemptId));
    if (!finishingSubmittedQuiz) {
      await this.contentLockService.assertOpenForUser(userId, itemId);
    }

    /**
     * Sequence validation:
     * Allow stopping if:
     * - current item matches progress.currentItem
     * OR
     * - previous item in sequence is already completed
     *
     * This prevents frontend/backend desync from blocking users after refresh.
     *
     * Skip strict validation for:
     * - QUIZ reattempt flows
     * - quizzes the server has recorded as skipped or out of attempts
     *
     * Optional items can be skipped, but only in sequence.
     */
    const skip = isSkipped
      ? await this.resolveSkipReason(item, userId, itemId, attemptId, cohortId)
      : null;
    if (item.type !== 'QUIZ' || skip?.reason === 'OPTIONAL') {
      await this.validateProgressPositionOrPreviousCompleted(
        progress,
        courseVersion,
        userId,
        courseId,
        courseVersionId,
        moduleId,
        sectionId,
        itemId,
        cohortId,
      );
    }

    // Whether the course was already completed before this call, so we only
    // fire the follow-up invite on the false->true transition (not on replays
    // of the last item).
    const wasAlreadyCompleted = progress.completed === true;
    let justCompleted = false;
    // Whether this update pushes the student across the follow-up threshold for
    // the first time, so the follow-up invite is offered once (not on every
    // subsequent progress event above the threshold).
    let crossedFollowUpThreshold = false;

    await this._withTransaction(async session => {
      let shouldCountCurrentItemAsCompleted = false;
      let stoppedWatchTime: any = null;

      // ----------------------------------------------------
      // 1. STOP WATCH TRACKING / ITEM COMPLETION VALIDATION
      // ----------------------------------------------------
      if (item.type !== 'QUIZ') {
        if (!isSkipped) {
          // Closes this student's open session for this item, falling back
          // from a stale client watchItemId to the latest open one.
          stoppedWatchTime =
            await this.progressRepository.stopItemTrackingForItem(
              watchItemId,
              userId,
              courseId,
              courseVersionId,
              itemId,
              cohortId,
              session,
            );

          if (!stoppedWatchTime) {
            // A concurrent stop may have completed the item already, which is
            // a genuine success. Otherwise nothing was completed, and saying
            // so lets the client keep the student on this item instead of
            // moving them on to a lesson the server will refuse to open.
            const completedMeanwhile =
              await this.progressRepository.isItemCompleted(
                userId,
                courseId,
                courseVersionId,
                itemId,
                cohortId,
                session,
              );
            if (completedMeanwhile) return;
            throw new BadRequestError(
              'Your progress on this lesson was not saved. Please reload the page and play it again.',
            );
          }

          await this.validateItemStopEligibility(
            item,
            itemId,
            userId,
            courseId,
            courseVersionId,
            attemptId,
            isSkipped,
            stoppedWatchTime,
            cohortId,
          );

          shouldCountCurrentItemAsCompleted = true;
        }
      }

      // ----------------------------------------------------
      // 2. DETERMINE NEXT ITEM
      // ----------------------------------------------------
      let nextItem = null;

      if (nextItemId) {
        const nextItemEntity = await this.itemRepo.readItemById(nextItemId);

        if (!nextItemEntity) {
          throw new BadRequestError('Invalid next item');
        }

        nextItem = {
          moduleId,
          sectionId,
          itemId: nextItemId,
        };
      } else {
        nextItem = await this.getNextItemInSequence(
          courseVersion,
          moduleId,
          sectionId,
          itemId,
        );
      }

      let isCompleted = !nextItem;

      // ----------------------------------------------------
      // 3. COURSE ITEM METADATA
      // ----------------------------------------------------
      const allCourseItemIds = await this.getAllItemIds(courseVersionId);
      const allCourseItemIdSet = new Set(
        allCourseItemIds.map(id => id.toString()),
      );
      const totalCourseItems = allCourseItemIdSet.size;

      // Fetched once and reused below (step 4's non-linear check and step 8's
      // percentage calculation both need this - it used to be queried twice).
      const completedItemsArray = await this.progressRepository.getCompletedItems(
        userId,
        courseId,
        courseVersionId,
        cohortId,
      );

      // The next item may already be completed, e.g. after an instructor
      // adds a lesson before items the student had finished. Pointing at it
      // would strand the student: a completed item can't be finished again,
      // so the pointer would never move and the course never complete. Move
      // on past completed items; running off the end counts as finishing the
      // last item. A quiz is only completed once passed, so this stops at one
      // still to pass. A next item chosen by the client is left as given.
      if (nextItem && !nextItemId) {
        const alreadyCompleted = new Set(
          completedItemsArray.map(id => id.toString()),
        );
        const visited = new Set<string>();
        while (
          nextItem &&
          alreadyCompleted.has(nextItem.itemId.toString()) &&
          !visited.has(nextItem.itemId.toString())
        ) {
          visited.add(nextItem.itemId.toString());
          nextItem = await this.getNextItemInSequence(
            courseVersion,
            nextItem.moduleId,
            nextItem.sectionId,
            nextItem.itemId,
          );
        }
        isCompleted = !nextItem;
      }

      // ----------------------------------------------------
      // 4. NON-LINEAR PROGRESSION FINAL COMPLETION CHECK
      // ----------------------------------------------------
      if (!linearProgressionEnabled && isCompleted) {
        const completedItemsSet = new Set(
          completedItemsArray.map(id => id.toString()),
        );

        if (shouldCountCurrentItemAsCompleted) {
          completedItemsSet.add(itemId);
        }

        // Hidden and deleted items aren't shown and can't be completed
        // (getCompletedItems leaves them out), so they don't count towards
        // finishing. Counting them kept the course one item short forever.
        const hiddenOrDeleted = new Set(
          (
            await this.progressRepository.getHiddenOrDeletedItems(
              courseVersionId,
              session,
            )
          ).map(i => i.itemId.toString()),
        );
        const requiredItemIds = Array.from(allCourseItemIdSet).filter(
          id => !hiddenOrDeleted.has(id),
        );
        const effectiveCompleted = requiredItemIds.filter(id =>
          completedItemsSet.has(id),
        ).length;

        isCompleted = effectiveCompleted >= requiredItemIds.length;

        if (!isCompleted) {
          nextItem = await this.findFirstIncompleteItemInSequence(
            courseVersion,
            completedItemsSet,
          );

          if (!nextItem) {
            nextItem = {
              moduleId,
              sectionId,
              itemId,
              completed: false,
            };
          }
        }
      }

      // ----------------------------------------------------
      // 5. DEFAULT PROGRESS PAYLOAD
      // ----------------------------------------------------
      let newProgress: Partial<IProgress> = isCompleted
        ? {
          currentModule: moduleId,
          currentSection: sectionId,
          currentItem: itemId,
          completed: true,
          completedAt: new Date(),
          ...(cohortId ? { cohortId: new ObjectId(cohortId) } : {}),
        }
        : {
          completed: false,
          currentModule: nextItem.moduleId,
          currentSection: nextItem.sectionId,
          currentItem: nextItem.itemId,
          ...(cohortId ? { cohortId: new ObjectId(cohortId) } : {}),
        };

      // ----------------------------------------------------
      // 6. QUIZ-SPECIFIC LOGIC
      // ----------------------------------------------------
      if (
        item.type === 'QUIZ' &&
        (!isSkipped || skip?.reason === 'NO_ATTEMPTS_LEFT')
      ) {
        const quizOutcome = await this.resolveQuizProgressOutcome(
          userId,
          itemId,
          skip?.attemptId ?? attemptId,
          cohortId,
          courseVersion,
          moduleId,
          sectionId,
          itemId,
          newProgress,
        );

        newProgress = quizOutcome.newProgress;
        shouldCountCurrentItemAsCompleted =
          quizOutcome.shouldCountCurrentItemAsCompleted;
      }

      // ----------------------------------------------------
      // 7. ENROLLMENT LOOKUP
      // ----------------------------------------------------
      const enrollment = await this.resolveEnrollment(
        userId,
        courseId,
        courseVersionId,
        cohortId,
      );

      // Throwing here — rather than returning — aborts the whole transaction,
      // so the watchTime row closed in step 1 above rolls back too. A silent
      // return previously let that write commit on its own: the item's
      // endTime got set with no corresponding progress update, which is
      // indistinguishable from a genuinely completed stop to the client (200
      // OK) while leaving the student's currentItem pointer stuck. Matches
      // the same missing-enrollment convention already used in
      // updateEnrollmentProgressPercent above.
      if (!enrollment) {
        throw new NotFoundError(
          'User has no enrollment for this course version — cannot record progress',
        );
      }

      // ----------------------------------------------------
      // 8. DERIVED PROGRESS CALCULATION
      // ----------------------------------------------------
      // completedItemsArray was already fetched once above (step 3/4 reuse
      // it too) - computeCourseProgressPercent takes it as a parameter
      // specifically so callers that already have it don't fetch it again.
      const {percentCompleted, completedCourseItemsCount} =
        await this.computeCourseProgressPercent(
          completedItemsArray,
          allCourseItemIdSet,
          totalCourseItems,
          courseVersionId,
          shouldCountCurrentItemAsCompleted ? itemId : undefined,
          session,
        );

      // ----------------------------------------------------
      // 9. GURU SETU OVERRIDE
      // ----------------------------------------------------
      if (isGuruSetuProgressCourse(courseId, courseVersionId)) {
        const guruProgress = await this.calculateGuruSetuProgress(
          userId,
          courseVersionId,
        );

        await this.enrollmentRepo.updateProgressPercentById(
          enrollment._id.toString(),
          guruProgress.percentCompleted,
          guruProgress.completedItemsCount,
          cohortId,
          session,
        );
      }

      // ----------------------------------------------------
      // 10. NORMAL ENROLLMENT PROGRESS UPDATE
      // ----------------------------------------------------
      await this.enrollmentRepo.updateProgressPercentById(
        enrollment._id.toString(),
        percentCompleted,
        completedCourseItemsCount,
        cohortId,
        session,
      );

      // Detect the first time the student reaches the follow-up threshold so we
      // can offer the next course once. Based purely on percent progress; the
      // course `completed` flag is left untouched.
      const previousPercent = enrollment.percentCompleted ?? 0;
      crossedFollowUpThreshold =
        previousPercent < FOLLOW_UP_INVITE_THRESHOLD &&
        percentCompleted >= FOLLOW_UP_INVITE_THRESHOLD;

      if (percentCompleted > 99) {
        // session must be passed here: without it, this recalculation reads
        // student-completion data from outside the still-open transaction,
        // missing the very item completion that triggered it, and its own
        // write then silently overwrites the correct percentCompleted step
        // 10 just computed with a stale, too-low value.
        //
        // This is also a best-effort consistency pass on top of the
        // authoritative update a few lines above, already part of this same
        // transaction -- it must never be the reason the student's actual
        // completion gets rolled back. recalculateStudentProgress throws
        // NotFoundError/BadRequestError for edge cases (e.g. a course with
        // no non-hidden items), which would otherwise abort this entire
        // transaction over a step whose job is only to double-check, not to
        // record, the completion.
        try {
          await this.recalculateStudentProgress(
            userId,
            courseId,
            courseVersionId,
            cohortId,
            session,
          );
        } catch (err) {
          // Only swallow the specific validation-edge-case errors
          // recalculateStudentProgress deliberately throws BEFORE any
          // write (NotFoundError/BadRequestError, e.g. "no items found for
          // this course version"). A genuine MongoDB-level error from one
          // of its own now-session-threaded writes must NOT be swallowed
          // here: by the time it's thrown, MongoDB has already marked
          // this transaction dead server-side, so silently continuing
          // doesn't "protect" step 10's write -- it just means the next
          // operation (step 11, the actual completion write) throws a
          // confusing NoSuchTransaction instead of the original, useful
          // error, while step 10 survives as a stale, inconsistent
          // partial write instead of a clean rollback. Let it propagate
          // so _withTransaction's existing retry/abort handling does the
          // right thing, the same as any other failure in this transaction.
          if (!(err instanceof NotFoundError || err instanceof BadRequestError)) {
            throw err;
          }
          console.error(
            `recalculateStudentProgress failed as a post-completion consistency check for user ${userId}, course ${courseId}/${courseVersionId}:`,
            err,
          );
        }
      }

      // ----------------------------------------------------
      // 11. FINAL PROGRESS UPDATE
      // ----------------------------------------------------
      const updatedProgress = await this.progressRepository.updateProgress(
        userId,
        courseId,
        courseVersionId,
        newProgress,
        cohortId,
        session,
      );
      if (!updatedProgress) {
        throw new InternalServerError('Progress could not be updated');
      }

      justCompleted = newProgress.completed === true && !wasAlreadyCompleted;
    });

    // Best-effort: when the student crosses the follow-up threshold (>=98%) or
    // just completed this course, create an exclusive invite to the configured
    // follow-up course. Runs outside the completion transaction and must never
    // break completion. InviteService de-dupes pending invites and skips
    // already-enrolled users, so the overlap at 100% is harmless.
    if (justCompleted || crossedFollowUpThreshold) {
      await this.triggerFollowUpInvite(userId, courseId, courseVersionId);
    }
  }

  /**
   * Course completion percentage, with hidden and soft-deleted items removed
   * from both sides of the fraction.
   *
   * Shared by the live stop path and the orphan recovery job so a recovered
   * session produces exactly the same numbers a normal stop would have.
   *
   * @param extraCompletedItemId item to count as complete on top of what the
   * watchTime records already show — the one being completed right now, whose
   * row may not be visible to the read inside this transaction.
   */
  private async computeCourseProgressPercent(
    completedItemsArray: string[],
    allCourseItemIdSet: Set<string>,
    totalCourseItems: number,
    courseVersionId: string,
    extraCompletedItemId?: string,
    session?: ClientSession,
  ): Promise<{percentCompleted: number; completedCourseItemsCount: number}> {
    let completedItemsSet = new Set(
      completedItemsArray.map(id => id.toString()),
    );

    if (extraCompletedItemId) {
      completedItemsSet.add(extraCompletedItemId);
    }

    const hiddenItems = await this.progressRepository.getHiddenOrDeletedItems(
      courseVersionId,
      session,
    );

    const hiddenSet = new Set(hiddenItems.map(i => i.itemId.toString()));

    completedItemsSet = new Set(
      Array.from(completedItemsSet).filter(id => !hiddenSet.has(id)),
    );

    const totalItems = totalCourseItems - hiddenSet.size;

    const completedCourseItemsCount = Array.from(allCourseItemIdSet).filter(
      id => completedItemsSet.has(id),
    ).length;

    const rawPercent =
      totalItems > 0 ? (completedCourseItemsCount / totalItems) * 100 : 0;

    return {
      percentCompleted: Math.min(100, parseFloat(rawPercent.toFixed(2))),
      completedCourseItemsCount,
    };
  }

  /**
   * Move a student's progress pointer past an item that has just been
   * completed, and refresh their enrollment percentage.
   *
   * This is the non-quiz portion of what stopItem does after it closes a watch
   * session, reused by the orphan recovery job (#1289) and the admin manual
   * unstick path (#1295). It deliberately leaves out stopItem's quiz rewind,
   * its Guru Setu override and its follow-up invite trigger — neither of
   * those callers handles quizzes, and neither should trigger a student
   * invite off the back of a background sweep or an admin action.
   *
   * If itemId has no next item in sequence, this marks the whole course
   * completed rather than refusing — callers advancing a student off their
   * literal last remaining item should be aware of that rather than
   * surprised by it.
   */
  private async advanceProgressAfterItemCompletion(
    userId: string,
    courseId: string,
    courseVersionId: string,
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohortId: string | undefined,
    session: ClientSession,
  ): Promise<boolean> {
    const nextItem = await this.getNextItemInSequence(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
    );

    const newProgress: Partial<IProgress> = nextItem
      ? {
        completed: false,
        currentModule: nextItem.moduleId,
        currentSection: nextItem.sectionId,
        currentItem: nextItem.itemId,
        ...(cohortId ? {cohortId: new ObjectId(cohortId)} : {}),
      }
      : {
        currentModule: moduleId,
        currentSection: sectionId,
        currentItem: itemId,
        completed: true,
        completedAt: new Date(),
        ...(cohortId ? {cohortId: new ObjectId(cohortId)} : {}),
      };

    const enrollment = await this.resolveEnrollment(
      userId,
      courseId,
      courseVersionId,
      cohortId,
    );

    if (!enrollment) {
      return false;
    }

    const allCourseItemIds = await this.getAllItemIds(courseVersionId);
    const allCourseItemIdSet = new Set(
      allCourseItemIds.map(id => id.toString()),
    );

    const completedItemsArray = await this.progressRepository.getCompletedItems(
      userId,
      courseId,
      courseVersionId,
      cohortId,
    );

    const {percentCompleted, completedCourseItemsCount} =
      await this.computeCourseProgressPercent(
        completedItemsArray,
        allCourseItemIdSet,
        allCourseItemIdSet.size,
        courseVersionId,
        itemId,
        session,
      );

    await this.enrollmentRepo.updateProgressPercentById(
      enrollment._id.toString(),
      percentCompleted,
      completedCourseItemsCount,
      cohortId,
    );

    const updatedProgress = await this.progressRepository.updateProgress(
      userId,
      courseId,
      courseVersionId,
      newProgress,
      cohortId,
      session,
    );

    return Boolean(updatedProgress);
  }

  /**
   * Admin-only manual unstick: advance a student's currentItem past whatever
   * item they are currently stuck on, without a genuine completion.
   *
   * Deliberately narrow by design (see #1295): who can call this is enforced
   * at the controller (admin only — not instructors, not the student), and
   * this moves exactly one item per call. To unstick a student several items
   * back, call it again — each call is independently audited.
   *
   * Never fabricates a completed watchTime, since the student didn't
   * actually watch the item — isItemCompleted/getCompletedItems only look at
   * watchTime, so this never shows up as a genuine completion. The skip is
   * recorded via recordAdminSkip so it stays distinguishable from an item
   * the student simply never reached, but — known, accepted limitation —
   * it is NOT excluded from computeCourseProgressPercent's denominator in
   * this version. A student advanced past N items this way will show a
   * percentage capped below 100% until admin skips are taught to that
   * calculation the way hidden/deleted items already are. Left out of this
   * change deliberately: that calculation is also what the live stopItem
   * completion path depends on, and widening it needs its own review rather
   * than riding in on an admin utility.
   */
  async adminAdvanceStuckStudent(
    userId: string,
    courseId: string,
    courseVersionId: string,
    reason: string,
    skippedBy: string,
    cohortId?: string,
  ): Promise<boolean> {
    return this._withTransaction(async session => {
      const progress = await this.progressRepository.findProgress(
        userId,
        courseId,
        courseVersionId,
        cohortId,
        session,
      );

      if (!progress) {
        throw new NotFoundError('Progress not found');
      }

      if (progress.completed) {
        throw new BadRequestError(
          'This student has already completed the course',
        );
      }

      const courseVersion = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );
      if (!courseVersion) {
        throw new NotFoundError('Course version not found');
      }

      const itemId = progress.currentItem.toString();
      const moduleId = progress.currentModule.toString();
      const sectionId = progress.currentSection.toString();

      await this.progressRepository.recordAdminSkip(
        userId,
        courseId,
        courseVersionId,
        {
          itemId,
          reason,
          skippedBy,
          skippedAt: new Date(),
        },
        cohortId,
        session,
      );

      const advanced = await this.advanceProgressAfterItemCompletion(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        moduleId,
        sectionId,
        itemId,
        cohortId,
        session,
      );

      if (!advanced) {
        throw new InternalServerError(
          'Could not advance progress — enrollment not found',
        );
      }

      return true;
    });
  }

  /**
   * Reconcile watch sessions that were started but never stopped.
   *
   * Completion in ViBe is "a watchTime row with a non-null endTime", and only
   * the stop API writes that field. When the stop call is lost — connection
   * dropped as the video ended, tab closed, request timed out — the row stays
   * open, the item never completes, and linear progression locks the student
   * out of everything after it with no way forward from the UI.
   *
   * This closes such a row at its lastSeenAt heartbeat, but only when the
   * resulting duration clears isValidWatchTime — the same bar the live stop
   * path enforces. Someone who opened a video and walked away fails that check
   * and stays incomplete, so this recovers lost progress without handing out
   * completions and without weakening linear progression.
   *
   * BLOG is the one exception to needing a heartbeat at all: isValidWatchTime
   * never checks duration for it (no minimum reading time exists in the live
   * path either), so a blog read fast enough to lose its stop call before the
   * first 15s heartbeat still gets closed here, falling back to startTime.
   *
   * Safe to run concurrently across instances and safe to re-run: closing is
   * guarded on the row still being open, and the pointer only moves when it is
   * still parked on the recovered item.
   */
  async recoverOrphanedWatchTimes(
    olderThanMinutes = 30,
    batchSize = 500,
  ): Promise<{
    scanned: number;
    closed: number;
    advanced: number;
    rejected: number;
    skipped: number;
  }> {
    const summary = {scanned: 0, closed: 0, advanced: 0, rejected: 0, skipped: 0};

    const olderThan = new Date(Date.now() - olderThanMinutes * 60 * 1000);
    const orphans = await this.progressRepository.findOrphanedWatchTimes(
      olderThan,
      batchSize,
    );
    summary.scanned = orphans.length;

    // Rows judged not recoverable, marked in one write at the end so the next
    // run does not re-examine them. Records that threw are deliberately left
    // unmarked, so a transient database error gets another attempt next sweep.
    const rejectedIds: (string | ObjectId)[] = [];

    // A batch is usually many students spread over a handful of course
    // versions, so the hidden-item lookup is cached rather than repeated per
    // record.
    const hiddenByVersion = new Map<string, Set<string>>();

    for (const orphan of orphans) {
      const itemId = orphan.itemId.toString();
      const courseId = orphan.courseId.toString();
      const courseVersionId = orphan.courseVersionId.toString();
      const userId = orphan.userId.toString();
      const cohortId = orphan.cohortId?.toString();

      try {
        const item = await this.itemRepo.readItemById(itemId);

        // QUIZ and PROJECT completion depends on a submission this job must
        // not invent; only watch-duration items can be judged from timestamps.
        if (!item || !WATCH_TIME_RECOVERABLE_ITEMS.has(item.type)) {
          rejectedIds.push(orphan._id);
          summary.skipped++;
          continue;
        }

        // Without a heartbeat there is no evidence of time spent -- for VIDEO
        // that is nothing to justify a completion against, since its
        // isValidWatchTime check depends on measuring elapsed time. BLOG is
        // different: isValidWatchTime never checks duration for it at all
        // ("no minimum reading time exists in the live path either" -- see
        // that check), so requiring a heartbeat here is stricter than the
        // rule this job is supposed to mirror. A blog read fast enough to
        // lose its stop call before the first 15s heartbeat would otherwise
        // never be recoverable. Fall back to startTime (0 measured duration)
        // for BLOG, matching what the live path already accepts unconditionally.
        if (!orphan.lastSeenAt && item.type !== 'BLOG') {
          rejectedIds.push(orphan._id);
          summary.skipped++;
          continue;
        }

        let hiddenItemIds = hiddenByVersion.get(courseVersionId);
        if (!hiddenItemIds) {
          const hiddenItems =
            await this.progressRepository.getHiddenOrDeletedItems(
              courseVersionId,
            );
          hiddenItemIds = new Set(hiddenItems.map(i => i.itemId.toString()));
          hiddenByVersion.set(courseVersionId, hiddenItemIds);
        }

        if (hiddenItemIds.has(itemId)) {
          rejectedIds.push(orphan._id);
          summary.skipped++;
          continue;
        }

        const endTime = new Date(orphan.lastSeenAt ?? orphan.startTime);

        if (!this.isValidWatchTime({...orphan, endTime}, item)) {
          rejectedIds.push(orphan._id);
          summary.rejected++;
          continue;
        }

        // The counters are derived from the return value rather than mutated
        // inside the callback: _withTransaction retries on transient errors, and
        // a retried body would otherwise count the same record twice.
        const outcome = await this._withTransaction(async session => {
          const closed = await this.progressRepository.closeOrphanedWatchTime(
            orphan._id,
            endTime,
            session,
          );

          // Another instance got there first; its run owns the advance.
          if (!closed) {
            return {closed: false, advanced: false};
          }

          const progress = await this.progressRepository.findProgress(
            userId,
            courseId,
            courseVersionId,
            cohortId,
          );

          // If the pointer has already moved past this item, closing the row
          // was the whole fix — the student is not stuck on it.
          if (!progress || progress.currentItem?.toString() !== itemId) {
            return {closed: true, advanced: false};
          }

          const courseVersion =
            await this.courseRepo.readVersion(courseVersionId);
          if (!courseVersion) {
            return {closed: true, advanced: false};
          }

          const advanced = await this.advanceProgressAfterItemCompletion(
            userId,
            courseId,
            courseVersionId,
            courseVersion,
            progress.currentModule.toString(),
            progress.currentSection.toString(),
            itemId,
            cohortId,
            session,
          );

          return {closed: true, advanced};
        });

        if (outcome?.closed) summary.closed++;
        if (outcome?.advanced) summary.advanced++;
      } catch (err) {
        // One bad record must not stop the sweep.
        console.error(
          `[watchtime-recovery] Failed to recover watchTime ${orphan._id?.toString()} ` +
            `(user ${userId}, item ${itemId}):`,
          err,
        );
        // A NotFoundError here means something this record depends on is
        // permanently gone -- itemRepo.readItemById and courseRepo.readVersion
        // both throw (not return null) when the item / course version can't
        // be found, so their `if (!item)` / `if (!courseVersion)` guards above
        // are unreachable and a deleted item or deleted course version ends
        // up here instead. That's not transient: leaving it unmarked (like
        // every other throw) means findOrphanedWatchTimes returns this exact
        // record again next sweep, hits the identical NotFoundError, forever.
        // Reject it like any other permanently-unrecoverable record instead.
        if (err instanceof NotFoundError) {
          rejectedIds.push(orphan._id);
          summary.rejected++;
        } else {
          summary.skipped++;
        }
      }
    }

    await this.progressRepository.markRecoveryAttempted(rejectedIds);

    return summary;
  }

  /**
   * If this course version has a follow-up invite configured, create an
   * exclusive invite to the target course for the completing student. The
   * underlying invite creation dedupes pending invites and skips already-
   * enrolled users, so this is safe to call on every completion.
   */
  private async triggerFollowUpInvite(
    userId: string,
    courseId: string,
    courseVersionId: string,
  ): Promise<void> {
    try {
      const courseSettings = await this.getCourseSettingService().readCourseSettings(
        courseId,
        courseVersionId,
      );

      const followUp = courseSettings?.settings?.followUpInvite;
      if (
        !followUp ||
        !followUp.enabled ||
        !followUp.courseId ||
        !followUp.courseVersionId
      ) {
        return;
      }

      const user = await this.userRepo.findById(userId);
      if (!user?.email) {
        return;
      }

      const inviteService = getContainer().get<InviteService>(
        NOTIFICATIONS_TYPES.InviteService,
      );

      // The created invite is automatically surfaced to the student as an
      // actionable notification card in their notification bell (InviteDropdown
      // lists pending invites), in addition to the completion-screen card and
      // the dashboard banner — so no separate notification record is needed.
      await inviteService.inviteUserToCourse(
        [{email: user.email, role: (followUp.role as EnrollmentRole) ?? 'STUDENT'}],
        followUp.courseId.toString(),
        followUp.courseVersionId.toString(),
        followUp.cohortId?.toString(),
        // System-initiated: there is no sender to check for admin. Whether a
        // cohort is set was decided when the follow-up was configured.
        true,
      );
    } catch (error) {
      // Never let follow-up invite failures break course completion.
      console.error(
        `Failed to create follow-up invite for user ${userId} after completing course ${courseId}/${courseVersionId}:`,
        error,
      );
    }
  }

  /**
   * Backfill the follow-up invite for every student who already *completed* the
   * source course version but never received the invite (because they finished
   * before it was configured). Invites are only sent to students who are not
   * already actively enrolled in the target course; pending-invite de-duplication
   * is handled by InviteService, so this is safe to re-run.
   *
   * @returns a summary of how many completers were found, skipped, and invited.
   */
  async backfillFollowUpInvites(
    courseId: string,
    courseVersionId: string,
  ): Promise<{
    completed: number;
    alreadyEnrolled: number;
    alreadyInvited: number;
    missingEmail: number;
    invited: number;
  }> {
    const courseSettings =
      await this.getCourseSettingService().readCourseSettings(
        courseId,
        courseVersionId,
      );

    const followUp = courseSettings?.settings?.followUpInvite;
    if (
      !followUp ||
      !followUp.enabled ||
      !followUp.courseId ||
      !followUp.courseVersionId
    ) {
      throw new BadRequestError(
        'This course version has no enabled follow-up invite to backfill.',
      );
    }

    const targetCourseId = followUp.courseId.toString();
    const targetVersionId = followUp.courseVersionId.toString();
    const targetCohortId = followUp.cohortId?.toString();
    const role = (followUp.role as EnrollmentRole) ?? 'STUDENT';

    // Select students by percent progress (>= threshold), not the `completed`
    // flag, so the follow-up course is made available to everyone who reached
    // the threshold — including those whose completion flag never flipped.
    const completedUserIds =
      await this.enrollmentRepo.getUserIdsAtOrAbovePercentForCourseVersion(
        courseId,
        courseVersionId,
        FOLLOW_UP_INVITE_THRESHOLD,
      );

    let alreadyEnrolled = 0;
    let alreadyInvited = 0;
    let missingEmail = 0;
    const emailSet = new Set<string>();

    const inviteRepo = getContainer().get<InviteRepository>(
      NOTIFICATIONS_TYPES.InviteRepo,
    );

    for (const userId of completedUserIds) {
      // Skip students who are already onboarded to the target course version.
      // COHORT-AGNOSTIC on purpose: anyone already actively enrolled in the target
      // course must not be re-invited, no matter which cohort they're in (or if the
      // configured follow-up cohort no longer exists). Passing the configured cohort
      // here is what re-invited already-enrolled learners when that cohort had been
      // deleted and their live enrollment was cohortless.
      const enrollment = await this.enrollmentRepo.findActiveEnrollment(
        userId,
        targetCourseId,
        targetVersionId,
      );
      if (enrollment) {
        alreadyEnrolled++;
        continue;
      }

      const user = await this.userRepo.findById(userId);
      if (!user?.email) {
        missingEmail++;
        continue;
      }
      const normalizedEmail = user.email.toLowerCase().trim();

      // Skip students who were already invited to the target course — a
      // still-pending invite or one they already accepted. Cohort-agnostic for the
      // same reason as the enrollment check above: a duplicate invite to the same
      // course must never be created just because the configured cohort differs.
      const existingInvite = await inviteRepo.findActiveInviteByEmailAndCourse(
        normalizedEmail,
        targetCourseId,
        targetVersionId,
      );
      if (existingInvite) {
        alreadyInvited++;
        continue;
      }

      emailSet.add(normalizedEmail);
    }

    const summary = {
      completed: completedUserIds.length,
      alreadyEnrolled,
      alreadyInvited,
      missingEmail,
      invited: emailSet.size,
    };

    if (emailSet.size === 0) {
      return summary;
    }

    const inviteService = getContainer().get<InviteService>(
      NOTIFICATIONS_TYPES.InviteService,
    );

    // InviteService de-dupes pending invites internally, so re-runs are safe.
    await inviteService.inviteUserToCourse(
      Array.from(emailSet).map(email => ({email, role})),
      targetCourseId,
      targetVersionId,
      targetCohortId,
      // Backfill of an already-configured follow-up; same reasoning as above.
      true,
    );

    return summary;
  }

  private validateProgressPosition(
    progress: IProgress,
    moduleId: string,
    sectionId: string,
    itemId: string,
  ): void {
    if (progress.currentModule?.toString() !== moduleId) {
      throw new BadRequestError(
        'Module ID does not match current progress position',
      );
    }

    if (progress.currentSection?.toString() !== sectionId) {
      throw new BadRequestError(
        'Section ID does not match current progress position',
      );
    }

    if (progress.currentItem?.toString() !== itemId) {
      throw new BadRequestError(
        'Item ID does not match current progress position',
      );
    }
  }

  // Validate whether the current item can be stopped
  private async validateItemStopEligibility(
    item: Item,
    itemId: string,
    userId: string,
    courseId: string,
    courseVersionId: string,
    attemptId?: string,
    isSkipped?: boolean,
    stoppedWatchTime?: IWatchTime,
    cohortId?: string,
  ): Promise<void> {
    const WATCH_TIME_REQUIRED_ITEMS = new Set<string>(['VIDEO', 'BLOG']);

    // 1 Watch-time based items
    if (WATCH_TIME_REQUIRED_ITEMS.has(item.type)) {
      this.validateWatchTime(item, stoppedWatchTime);
      return;
    }

    // 2 Quiz validation
    // if (item.type === 'QUIZ') {
    //   await this.validateQuizStop(itemId, userId, courseId,
    //     courseVersionId, attemptId, isSkipped);
    //   return;
    // }

    // 3 Project validation
    if (item.type === 'PROJECT') {
      await this.validateProjectStop(itemId, userId, courseId, courseVersionId, cohortId);
      return;
    }
  }

  private validateWatchTime(item: Item, stoppedWatchTime?: IWatchTime): void {
    if (!stoppedWatchTime) {
      throw new BadRequestError('Watch time not found');
    }

    if (!this.isValidWatchTime(stoppedWatchTime, item)) {
      throw new BadRequestError('Invalid watch time');
    }
  }

  private async validateQuizStop(
    // when a quiz is failed then also stop is being called at frontend
    itemId: string,
    userId: string,
    courseId: string,
    courseVersionId: string,
    attemptId?: string,
    isSkipped?: boolean,
  ): Promise<void> {
    if (isSkipped) return;

    const submittedQuiz = await this.submissionRepository.get(
      itemId,
      userId,
      attemptId,
    );

    if (!submittedQuiz) {
      throw new BadRequestError('Quiz not submitted');
    }

    if (submittedQuiz.gradingResult?.gradingStatus == 'FAILED') {
      throw new BadRequestError('Quiz not passed, cannot stop the item');
    }
  }

  private async validateProjectStop(
    itemId: string,
    userId: string,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
  ): Promise<void> {
    const projectSubmission = await this.projectSubmissionRepo.getByUser(
      userId,
      courseVersionId,
      courseId,
      cohortId,
    );

    if (
      !projectSubmission ||
      projectSubmission.projectId.toString() !== itemId
    ) {
      throw new BadRequestError('Project not submitted');
    }
  }

  async updateProgress(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    watchItemId?: string,
    attemptId?: string,
    isSkipped?: boolean,
    cohort?: string,
  ): Promise<void> {
    return this._withTransaction(async session => {
      /* ----------------------------------
       * 1. Parallel initial validations
       * ---------------------------------- */
      const [, , item] = await Promise.all([
        this.verifyDetails(userId, courseId, courseVersionId),
        this.verifyProgress(
          userId,
          courseId,
          courseVersionId,
          moduleId,
          sectionId,
          itemId,
        ),
        this.itemRepo.readItem(courseVersionId, itemId, session),
      ]);

      if (!item) {
        throw new NotFoundError('Item not found in Course Version');
      }

      /* ----------------------------------
       * 2. Item-type specific validation
       * ---------------------------------- */
      if (item.type === 'VIDEO' || item.type === 'BLOG') {
        const watchTime = await this.progressRepository.getWatchTimeById(
          watchItemId,
          session,
        );
        if (!watchTime) {
          throw new NotFoundError('Watch time not found');
        }
        if (!this.isValidWatchTime(watchTime, item)) {
          throw new BadRequestError(
            'Watch time is not valid, the user did not watch the item long enough',
          );
        }
      } else if (item.type === 'QUIZ' && !isSkipped) {
        const submittedQuiz = await this.submissionRepository.get(
          itemId,
          userId,
          attemptId,
          cohort,
          session,
        );
        if (!submittedQuiz) {
          throw new BadRequestError(
            'Quiz not submitted or attemptId is invalid',
          );
        }
        // Quiz validation will be done after courseVersion is fetched
      } else if (item.type === 'PROJECT') {
        const projectSubmission = await this.projectSubmissionRepo.getByUser(
          userId,
          courseVersionId,
          courseId,
          cohort,
          session,
        );
        if (
          !projectSubmission ||
          projectSubmission.projectId.toString() !== itemId
        ) {
          throw new BadRequestError('Project not submitted yet');
        }
      }

      /* ----------------------------------
       * 3. Course version + progress
       * ---------------------------------- */
      const courseVersion = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );
      if (!courseVersion) {
        throw new NotFoundError('Course version not found');
      }

      const newProgress = await this.getNewProgress(
        courseVersion,
        moduleId,
        sectionId,
        itemId,
        userId,
      );
      if (!newProgress) return;

      /* ----------------------------------
       * 4. Skipped blank quizzes (already optimal)
       * ---------------------------------- */
      if (newProgress.skippedBlankQuizIds?.length) {
        await Promise.all(
          newProgress.skippedBlankQuizIds.map(async blankQuizId => {
            await this.progressRepository.startItemTracking(
              userId,
              courseId,
              courseVersionId,
              blankQuizId,
              null,
              session,
            );

            const watchTimeRecords = await this.progressRepository.getWatchTime(
              userId,
              blankQuizId,
              courseId,
              courseVersionId,
              undefined,
              session,
            );

            if (watchTimeRecords?.length) {
              await this.progressRepository.stopItemTracking(
                watchTimeRecords[0]._id.toString(),
                session,
              );
            }
          }),
        );
      }

      /* ----------------------------------
       * 5. Parallel final updates
       * ---------------------------------- */
      const [, updatedProgress] = await Promise.all([
        this.updateEnrollmentProgressPercent(
          userId,
          courseId,
          courseVersionId,
          session,
        ),
        this.progressRepository.updateProgress(
          userId,
          courseId,
          courseVersionId,
          newProgress,
          cohort,
          session,
        ),
      ]);

      if (!updatedProgress) {
        throw new InternalServerError('Progress could not be updated');
      }
    });
  }

  // helper to reset quiz related data
  private async resetUserQuizData(
    userId: string,
    quizItemIds: string[],
    session: ClientSession,
    cohortId?: string,
  ): Promise<void> {
    if (!quizItemIds.length) return;

    // Fetch all quizzes in one go
    const quizzes = await this.quizRepo.getByIds(quizItemIds, session);

    const maxAttemptsMap = quizzes.reduce(
      (acc, quiz) => {
        acc[quiz._id.toString()] = quiz?.details?.maxAttempts || 0;
        return acc;
      },
      {} as Record<string, number>,
    );

    // Collect attemptIds to delete and bulk ops for all collections
    const { attemptDeletes, metricsUpdates, submissionDeletes } =
      await this.progressRepository.prepareBulkQuizOperations(
        userId,
        quizItemIds,
        maxAttemptsMap,
        cohortId,
        session,
      );

    // Run the three bulk operations in parallel
    await Promise.all([
      this.progressRepository.executeBulkAttemptDelete(attemptDeletes, session),
      this.userQuizMetricsRepository.executeBulkMetricsReset(
        metricsUpdates,
        session,
      ),
      this.submissionRepository.executeBulkSubmissionDelete(
        userId,
        submissionDeletes,
        session,
      ),
    ]);
  }

  // helper to reset project submission data
  private async resetUserProjectData(
    userId: string,
    projectItemIds: string[],
    courseVersionId: string,
    session: ClientSession,
    cohortId?: string
  ): Promise<void> {
    if (!projectItemIds.length) return;

    // Delete all project submissions for the user in this course version
    await this.projectSubmissionRepo.deleteByUserAndVersion(
      userId,
      courseVersionId,
      cohortId,
      session,
    );
  }

  /**
   * Refreshes the student's saved course percentage after they first pass a
   * quiz. Other items do this in stopItem, but a quiz is completed when it is
   * submitted, so the percentage used to stay one item short until the next
   * lesson was finished, or for good when the quiz was the last item.
   *
   * Never throws: the quiz result is already saved, and a stale percentage
   * must not make a passed quiz look like a failed submission.
   */
  async refreshPercentAfterQuizPass(
    userId: string,
    quizId: string,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
  ): Promise<void> {
    try {
      if (isGuruSetuProgressCourse(courseId, courseVersionId)) {
        await this.updateEnrollmentProgressPercent(
          userId,
          courseId,
          courseVersionId,
          undefined,
          false,
          undefined,
          undefined,
          cohortId,
        );
        return;
      }

      const [enrollment, allItemIds, completedItems] = await Promise.all([
        this.resolveEnrollment(userId, courseId, courseVersionId, cohortId),
        this.getAllItemIds(courseVersionId),
        this.progressRepository.getCompletedItems(
          userId,
          courseId,
          courseVersionId,
          cohortId,
        ),
      ]);
      if (!enrollment) return;

      const allItemIdSet = new Set(allItemIds);
      const percentFor = (completed: string[]) =>
        this.computeCourseProgressPercent(
          completed,
          allItemIdSet,
          allItemIdSet.size,
          courseVersionId,
        );
      const [before, now] = await Promise.all([
        percentFor(completedItems.filter(id => id.toString() !== quizId)),
        percentFor(completedItems),
      ]);

      await this.enrollmentRepo.updateProgressPercentById(
        enrollment._id.toString(),
        now.percentCompleted,
        now.completedCourseItemsCount,
        cohortId,
      );

      // stopItem offers the follow-up course when an item takes the student
      // past the threshold. When that item is a quiz, it has to happen here:
      // the next stopItem would find them already past it.
      if (
        before.percentCompleted < FOLLOW_UP_INVITE_THRESHOLD &&
        now.percentCompleted >= FOLLOW_UP_INVITE_THRESHOLD
      ) {
        await this.triggerFollowUpInvite(userId, courseId, courseVersionId);
      }
    } catch (error) {
      console.error(
        `Failed to refresh progress percent for user ${userId} after passing quiz ${quizId}:`,
        error,
      );
    }
  }

  async handleQuizeProgressAfterSubmission(
    userId: string | ObjectId,
    quizId: string,
    courseId: string,
    courseVersionId: string,
    isPassed: boolean,
    watchItemId?: string,
    cohortId?: string,
    quizModuleId?: string,
    quizSectionId?: string,
  ) {
    return this._withTransaction(async session => {
      // Fetch progress and course version in parallel
      const [progress, courseVersion] = await Promise.all([
        this.progressRepository.findProgress(userId, courseId, courseVersionId, cohortId, session),
        this.courseRepo.readVersion(courseVersionId),
    ]);

    if (!progress || !courseVersion) {
      throw new NotFoundError('Progress or Course Version not found');
    }

      // Passing a quiz again for practice must not move the student: the quiz
      // is already completed, and they may be well past it. The exception is
      // a student whose current item is this quiz, who still has to move on.
      const isPracticeRetake =
        (progress.completed || progress.currentItem?.toString() !== quizId) &&
        (await this.progressRepository.isItemCompleted(
          userId.toString(),
          courseId,
          courseVersionId,
          quizId,
          cohortId,
          session,
        ));
      if (isPracticeRetake) return;

    // const courseVersion = await this.courseRepo.readVersion(courseVersionId);

      if (isPassed) {
        // Prefer the quiz's actual module/section over the cursor's current
        // position — the cursor can be stale if it drifted ahead via optimistic
        // UI, which would make getNextItemInSequence check "is this the last
        // item" against the wrong section and silently fail to roll over into
        // the next module.
        const nextItemDetails = await this.getNextItemInSequence(
          courseVersion,
          quizModuleId || progress.currentModule.toString(),
          quizSectionId || progress.currentSection.toString(),
          quizId,
        );

      if (!nextItemDetails) {
        // Course completed → reset to first item
        const initialProgress = await this.initializeProgress(
          userId.toString(),
          courseId,
          courseVersionId,
          courseVersion,
        );

        const newProgress = {
          completed: true,
          completedAt: new Date(),
          currentModule: initialProgress.currentModule,
          currentSection: initialProgress.currentSection,
          currentItem: initialProgress.currentItem,
          skippedBlankQuizIds: [],
        };

        await this.progressRepository.updateProgress(
          userId.toString(),
          courseId,
          courseVersionId,
          newProgress,
          cohortId,
          session,
        );
      } else {
        const newProgress = {
          currentModule: nextItemDetails.moduleId,
          currentSection: nextItemDetails.sectionId,
          currentItem: nextItemDetails.itemId,
        };

        await this.progressRepository.updateProgress(
          userId,
          courseId,
          courseVersionId,
          newProgress,
          cohortId,
          session,
        );
      }
    } else {
        // Back to the video before the quiz, which the student must watch
        // again before retaking it (see isRewatchOfCurrentVideo). Matches the
        // send-back in resolveQuizProgressOutcome.
        const quizModule = quizModuleId || progress.currentModule.toString();
        const quizSection = quizSectionId || progress.currentSection.toString();
        // With no video to watch again, they stay on the quiz: the lesson before
        // it is already completed and can't be finished again, so sending them
        // there would leave them stuck with the quiz locked.
        const retryFrom = (await this.getPreviousVideoItem(
          courseVersion,
          quizModule,
          quizSection,
          quizId,
        )) ?? {moduleId: quizModule, sectionId: quizSection, itemId: quizId};

        await this.progressRepository.updateProgress(
          userId,
          courseId,
          courseVersionId,
          {
            currentModule: retryFrom.moduleId,
            currentSection: retryFrom.sectionId,
            currentItem: retryFrom.itemId,
          },
          cohortId,
          session,
        );
    }
    // if we refresh the quiz page after passing then the student will land on next item
    //  and as the stop item is not called for that quiz endtime will never be created
    // Only mark quiz as completed (set endTime) if it was actually passed
    if (isPassed) {
      let resolvedWatchItemId = watchItemId;

      if (!resolvedWatchItemId) {
        // Look up the most recent active watch time for this user and item
        const activeWatchTimes = await this.progressRepository.getWatchTime(
          userId.toString(),
          quizId,
          courseId,
          courseVersionId,
          cohortId,
          session,
        );
        
        if (activeWatchTimes && activeWatchTimes.length > 0) {
          // Find one that doesn't have an endTime
          const active = activeWatchTimes.find(wt => !wt.endTime);
          if (active) {
            resolvedWatchItemId = active._id?.toString();
          } else {
             // If all are stopped, fallback to the latest one
            resolvedWatchItemId = activeWatchTimes[activeWatchTimes.length - 1]._id?.toString();
          }
        }
      }

      if (!resolvedWatchItemId) {
        console.warn(`[handleQuizeProgressAfterSubmission] Could not resolve watchItemId for user ${userId} and quiz ${quizId}.`);
        // If we really can't find it, we skip stopping the item.
        return;
      }

      const watchTime = await this.progressRepository.findWatchTimeById(
        resolvedWatchItemId
      );
      if (watchTime && watchTime.itemId.toString() !== quizId) {
        throw new BadRequestError('Watch item does not correspond to the quiz');
      }
      const isItemCompleted = await this.progressRepository.isItemCompleted(
        userId.toString(),
        courseId,
        courseVersionId,
        quizId,
        cohortId,
      )

        if (!isItemCompleted && resolvedWatchItemId) {
          await this.progressRepository.stopItemTracking(
            resolvedWatchItemId,
            session,
          );
        }
      }
    }); // close transaction
  }

  // Admin Level Endpoint
  async resetCourseProgress(
    userId: string,
    courseId: string,
    courseVersionId: string,
    cohortId?: string,
  ): Promise<void> {
    return this._withTransaction(async session => {
      // Run verify + courseVersion fetch in parallel
      const [_, courseVersion] = await Promise.all([
        this.verifyDetails(userId, courseId, courseVersionId),
        this.courseRepo.readVersion(courseVersionId),
      ]);

      // Initialize progress (depends on courseVersion)
      const updatedProgress: IProgress = await this.initializeProgress(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        cohortId,
      );
      // console.log("Initialized progress for resetCourseProgress:", updatedProgress);
      // Collect itemsGroupIds from courseModules
      const itemsGroupIds: string[] = [];
      for (const module of courseVersion.modules || []) {
        for (const section of module.sections || []) {
          if (section.itemsGroupId) {
            itemsGroupIds.push(section.itemsGroupId as string);
          }
        }
      }

      // Fetch itemGroups in parallel
      const itemsGroups = await Promise.all(
        itemsGroupIds.map(id => this.itemRepo.readItemsGroup(id, session)),
      );

      // Collect quizItemIds and projectItemIds
      const quizItemIds: string[] = [];
      const projectItemIds: string[] = [];

      for (const group of itemsGroups) {
        for (const item of group.items || []) {
          if (item.type === 'QUIZ') {
            quizItemIds.push(item._id.toString());
          } else if (item.type === 'PROJECT') {
            projectItemIds.push(item._id.toString());
          }
        }
      }

      // Run watchTime deletion, enrollment progress update, and data reset in parallel
      await Promise.all([
        this.progressRepository.deleteUserWatchTimeByCourseVersion(
          userId,
          courseId,
          courseVersionId,
          cohortId,
          session,
        ),
        this.updateEnrollmentProgressPercent(
          userId,
          courseId,
          courseVersionId,
          session,
          true,
          undefined,
          0,
          cohortId
        ),
        quizItemIds.length
          ? this.resetUserQuizData(userId, quizItemIds, session, cohortId)
          : Promise.resolve(),
        projectItemIds.length
          ? this.resetUserProjectData(
            userId,
            projectItemIds,
            courseVersionId,
            session,
            cohortId,
          )
          : Promise.resolve(),
      ]);

      // Finally, replace progress (sequential, depends on updatedProgress)
      const result = await this.progressRepository.findAndReplaceProgress(
        userId,
        courseId,
        courseVersionId,
        {
          currentModule: updatedProgress.currentModule,
          currentSection: updatedProgress.currentSection,
          currentItem: updatedProgress.currentItem,
          completed: false,
        },
        cohortId,
        session,
      );

      if (!result) {
        throw new InternalServerError('Progress could not be reset');
      }
    });
  }

  async unenrollUser(
    userId: string,
    courseId: string,
    courseVersionId: string,
    enrollmentId: string,
    cohortId?: string,
    session?: ClientSession,
  ): Promise<void> {
    return this._withTransaction(async session => {
      const [_, courseVersion] = await Promise.all([
        this.verifyDetails(userId, courseId, courseVersionId),
        this.courseRepo.readVersion(courseVersionId),
      ]);

      // Collect quizItemIds and projectItemIds
      // const quizItemIds: string[] = [];
      const projectItemIds: string[] = [];

      // Collect itemsGroupIds from courseModules
      const itemsGroupIds: string[] = [];
      for (const module of courseVersion.modules || []) {
        for (const section of module.sections || []) {
          if (section.itemsGroupId) {
            itemsGroupIds.push(section.itemsGroupId as string);
          }
        }
      }

      // Fetch itemGroups in parallel
      // const itemsGroups = await Promise.all(
      //   itemsGroupIds.map(id => this.itemRepo.readItemsGroup(id, session)),
      // );
      let itemsGroups: ItemsGroup[] = [];
      for (const id of itemsGroupIds) {
        try {
          const group = await this.itemRepo.readItemsGroup(id, session);
          itemsGroups.push(group);
        } catch (err) {
          if (err instanceof NotFoundError) {
            console.warn(
              `[unenrollUser] Missing ItemsGroup ${id}. Skipping cleanup for this group.`,
            );
            continue;
          }
          throw err; // unknown error → fail transaction
        }
      }

      for (const group of itemsGroups) {
        for (const item of group.items || []) {
          // if (item.type === 'QUIZ') {
          //   quizItemIds.push(item._id.toString());
          // } else
          if (item.type === 'PROJECT') {
            projectItemIds.push(item._id.toString());
          }
        }
      }

      // Run watchTime deletion, enrollment progress update, and data reset in parallel
      await Promise.all([
        this.progressRepository.deleteProgress(
          userId,
          courseId,
          courseVersionId,
          cohortId,
          session,
        ),
        this.progressRepository.deleteUserWatchTimeByCourseVersion(
          userId,
          courseId,
          courseVersionId,
          cohortId,
          session,
        ),
        this.enrollmentRepo.deleteEnrollment(
          userId,
          courseId,
          courseVersionId,
          enrollmentId,
          cohortId,
          session,
        ),
        // quizItemIds.length
        //   ? this.resetUserQuizData(userId, quizItemIds, session)
        //   : Promise.resolve(),
        projectItemIds.length
          ? this.resetUserProjectData(
            userId,
            projectItemIds,
            courseVersionId,
            session,
            cohortId
          )
          : Promise.resolve(),
      ]);
    });
  }

  async getCompletedItems(
    userId: string,
    courseId: string,
    courseVersionId: string,
  ): Promise<String[]> {
    // Verify if the user, course, and course version exist
    await this.verifyDetails(userId, courseId, courseVersionId);

    const progress = await this.progressRepository.getCompletedItems(
      userId,
      courseId,
      courseVersionId,
    );

    if (!progress) {
      throw new NotFoundError('Progress not found');
    }

    // Return the completed items
    return progress;
  }

  async getTotalWatchtimeOfUser(userId: string) {
    const watchItems = await this.progressRepository.getAllWatchTime(userId);
    let totalWatchTime = 0;
    watchItems.forEach(watchItem => {
      if (watchItem.startTime && watchItem.endTime) {
        const startTime = new Date(watchItem.startTime);
        const endTime = new Date(watchItem.endTime);
        totalWatchTime += (endTime.getTime() - startTime.getTime()) / 1000; // Convert to seconds
      }
    });
    return totalWatchTime;
  }

  async resetCourseProgressToModule(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    cohort?: string,
  ): Promise<void> {
    return this._withTransaction(async session => {
      await this.verifyDetails(userId, courseId, courseVersionId);

      const courseVersion = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );

      const module = this.findModule(courseVersion, moduleId);

      const newProgress = await this.initializeProgressToModule(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        moduleId,
        cohort,
      );

      const itemsGroupIds = module.sections.map(s => s.itemsGroupId as string);

      const { itemIds, quizItemIds } = await this.collectItemsFromGroups(
        itemsGroupIds,
        session,
      );

      const completedItemCount =
        await this.getUserProgressPercentageWithoutTotal(
          userId,
          courseId,
          courseVersionId,
          cohort,
          session,
        );

      const deletedCount = await this.clearWatchTime(userId, itemIds, session);

      await this.updateEnrollmentProgressPercent(
        userId,
        courseId,
        courseVersionId,
        session,
        false,
        undefined,
        completedItemCount - deletedCount,
        cohort
      );

      if (quizItemIds.length) {
        await this.resetUserQuizData(userId, quizItemIds, session, cohort);
      }

      await this.progressRepository.findAndReplaceProgress(
        userId,
        courseId,
        courseVersionId,
        {
          currentModule: newProgress.currentModule,
          currentSection: newProgress.currentSection,
          currentItem: newProgress.currentItem,
          completed: false,
        },
        cohort,
        session,
      );
    });
  }

  async resetCourseProgressToSection(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    cohort?: string,
  ) {
    return this._withTransaction(async session => {
      await this.verifyDetails(userId, courseId, courseVersionId);

      const courseVersion = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );

      const module = this.findModule(courseVersion, moduleId);
      const section = this.findSection(module, sectionId);

      const newProgress = await this.initializeProgressToSection(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        moduleId,
        sectionId,
        cohort
      );

      const { itemIds, quizItemIds } = await this.collectItemsFromGroups(
        [section.itemsGroupId as string],
        session,
      );

      const completedItemCount =
        await this.getUserProgressPercentageWithoutTotal(
          userId,
          courseId,
          courseVersionId,
          cohort,
          session,
        );

      const deletedCount = await this.clearWatchTime(userId, itemIds, session);

      await this.updateEnrollmentProgressPercent(
        userId,
        courseId,
        courseVersionId,
        session,
        false,
        undefined,
        completedItemCount - deletedCount,
        cohort
      );

      if (quizItemIds.length) {
        await this.resetUserQuizData(userId, quizItemIds, session, cohort);
      }

      await this.progressRepository.findAndReplaceProgress(
        userId,
        courseId,
        courseVersionId,
        {
          currentModule: newProgress.currentModule,
          currentSection: newProgress.currentSection,
          currentItem: newProgress.currentItem,
          completed: false,
        },
        cohort,
        session,
      );
    });
  }

  async resetCourseProgressToItem(
    userId: string,
    courseId: string,
    courseVersionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    cohort?: string,
  ) {
    return this._withTransaction(async session => {
      await this.verifyDetails(userId, courseId, courseVersionId);

      const courseVersion = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );

      const module = this.findModule(courseVersion, moduleId);
      const section = this.findSection(module, sectionId);

      const itemsGroup = await this.itemRepo.readItemsGroup(
        section.itemsGroupId as string,
        session,
      );

      const quizItemIds =
        itemsGroup.items
          ?.filter(i => i.type === 'QUIZ' && i._id.toString() === itemId)
          .map(i => i._id.toString()) ?? [];

      if (quizItemIds.length) {
        await this.resetUserQuizData(userId, quizItemIds, session);
      }

      const newProgress = await this.initializeProgressToItem(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        moduleId,
        sectionId,
        itemId,
        cohort
      );

      const completedItemCount =
        await this.getUserProgressPercentageWithoutTotal(
          userId,
          courseId,
          courseVersionId,
          cohort,
          session,
        );

      const deletedCount = await this.clearWatchTime(userId, [itemId], session);

      await this.updateEnrollmentProgressPercent(
        userId,
        courseId,
        courseVersionId,
        session,
        false,
        undefined,
        completedItemCount - deletedCount,
        cohort
      );

      await this.progressRepository.findAndReplaceProgress(
        userId,
        courseId,
        courseVersionId,
        {
          currentModule: newProgress.currentModule,
          currentSection: newProgress.currentSection,
          currentItem: newProgress.currentItem,
          completed: false,
        },
        cohort,
        session,
      );
    });
  }

  async getWatchTime(
    userId: string,
    itemId: string,
    courseId?: string,
    courseVersionId?: string,
    cohortId?: string,
  ): Promise<WatchTime[]> {
    if (courseId && courseVersionId)
      await this.verifyDetails(userId, courseId, courseVersionId);
    const watchTime = await this.progressRepository.getWatchTime(
      userId,
      itemId,
      courseId,
      courseVersionId,
      cohortId,
    );

    if (!watchTime) {
      throw new NotFoundError('Watch time not found');
    }
    return watchTime;
  }

  async upsertWatchTime(
    userId: string,
    watchItemId: string,
    itemId: string,
    cohortId?: string,
  ): Promise<string> {
    // Step 1 — check if watch time record exists
    const existingWatchTime = await this.progressRepository.getWatchTimeById(
      watchItemId,
    );

    if (existingWatchTime) {
      // Step 2 — record exists, update lastSeenAt to now
      // endTime is exclusively owned by stop API to signal completion
      await this.progressRepository.updateLastSeen(watchItemId);
      return watchItemId;
    } else {
      // Step 3 — record does not exist, this should not happen
      // because start API creates the record
      // but just in case, throw an error
      throw new NotFoundError('Watch time record not found');
    }
  }

  // In ProgressService.ts
  async skipItem(
    userId: string,
    courseId: string,
    courseVersionId: string,
    itemId: string,
    cohortId?: string,
    session?: ClientSession,
  ): Promise<{ message: String; alreadyCompleted: Boolean }> {
    await this.contentLockService.assertOpenForUser(userId, itemId);

    const item = await this.itemRepo.readItem(courseVersionId, itemId);
    if (!item) {
      throw new NotFoundError(`Item ${itemId} not found`);
    }

    // if (item.isOptional !== true) {
    //   throw new BadRequestError('Item is not marked as optional');
    // }

    // Get or create progress

    let progress = await this.progressRepository.findProgress(
      userId,
      courseId,
      courseVersionId,
      cohortId,
      session,
    );

    // If no progress exists, create a new one starting at this item
    if (!progress) {
      throw new Error('Progress not found');
    }

    // Get the course version first
    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) {
      throw new NotFoundError('Course version not found');
    }

    // // First, check if a watch time record already exists for this item
    // const existingWatchTime = await this.progressRepository.getWatchTime(
    //   userId,
    //   itemId,
    //   courseId,
    //   courseVersionId,
    //   session,
    // );

    // let watchTimeId;
    // if (!existingWatchTime || existingWatchTime.length === 0) {
    //   // No existing watch time, create a new one
    //   watchTimeId = await this.progressRepository.startItemTracking(
    //     userId,
    //     courseId,
    //     courseVersionId,
    //     itemId,
    //     session,
    //   );

    //   if (watchTimeId) {
    //     // Mark the item as completed by stopping the watch time
    //     await this.progressRepository.stopItemTracking(watchTimeId, session);
    //   }
    // } else {
    //   // Use the existing watch time ID
    //   if (existingWatchTime && existingWatchTime.length > 0) {
    //     watchTimeId = existingWatchTime[0]._id;
    //     // Ensure the watch time is marked as completed
    //     await this.progressRepository.stopItemTracking(watchTimeId, session);
    //   }
    // }

    const alreadyCompleted = await this.progressRepository.isItemCompleted(
      userId,
      courseId,
      courseVersionId,
      itemId,
      cohortId,
      session,
    );

    if (!alreadyCompleted) {
      // ── ###. Item not yet completed → create + immediately close a watchTime ──
      // No open record at all → start one and stop it right away
      const watchTimeId = await this.progressRepository.startItemTracking(
        userId,
        courseId,
        courseVersionId,
        itemId,
        cohortId,
        session,
      );

      if (!watchTimeId) {
        throw new InternalServerError(
          `Failed to create watch-time record for item ${itemId}`,
        );
      }

      await this.progressRepository.stopItemTracking(watchTimeId, session);
    }
    // ── ### Already completed  fall through without touching watchTime

    // Get the next item
    const nextItem = await this.getNextItemInSequence(
      courseVersion,
      progress?.currentModule?.toString(),
      progress?.currentSection?.toString(),
      itemId,
    );

    if (!nextItem) {
      // If no next item, mark the course as completed
      // await this.progressRepository.updateProgress(
      //   userId,
      //   courseId,
      //   courseVersionId,
      //   {
      //     completed: true,
      //     currentItem: null,
      //   },
      //   session,
      // );
      // return {message: 'Course completed - no next item found'};
      const initialProgress = await this.initializeProgress(
        userId,
        courseId,
        courseVersionId,
        courseVersion,
        cohortId
      );

      await this.progressRepository.updateProgress(
        userId,
        courseId,
        courseVersionId,
        {
          completed: true,
          currentModule: initialProgress.currentModule,
          currentSection: initialProgress.currentSection,
          currentItem: initialProgress.currentItem,
        },
        cohortId,
        session,
      );

      return { message: 'Course completed - reset to start', alreadyCompleted };
    }

    // Update progress to the next item
    await this.progressRepository.updateProgress(
      userId,
      courseId,
      courseVersionId,
      {
        currentItem: nextItem.itemId,
        currentModule: nextItem.moduleId,
        currentSection: nextItem.sectionId,
      },
      cohortId,
      session,
    );

    return {
      message: alreadyCompleted
        ? 'Item was already completed – progress advanced'
        : 'Item skipped successfully',
      alreadyCompleted,
    };
  }
  async getFirstItem(versionId: string) {
    if (!versionId) {
      throw new BadRequestError('Version ID is required');
    }
    return this.itemRepo.getFirstOrderItems(versionId);
  }
  async getLeaderboard(
    userId: string,
    courseId: string,
    courseVersionId: string,
    page: number = 1,
    limit: number = 10,
    cohortId?: string,
  ): Promise<{
    finishers: { data: LeaderboardEntry[]; total: number };
    active: {
      data: LeaderboardEntry[];
      total: number;
      totalPages: number;
      currentPage: number;
    };
    myStats: LeaderboardEntry | null;
  }> {
    // Get all progress records for this course version
    const progressRecords =
      await this.progressRepository.getAllProgressForCourseVersion(
        courseId,
        courseVersionId,
        cohortId,
      );

    // Get all enrollments to fetch completion percentages + start dates
    const enrollments = await this.enrollmentRepo.getEnrollmentsByCourseVersion(
      courseId,
      courseVersionId,
      cohortId,
    );

    const enrollmentMap = new Map<
      string,
      { completionPercentage: number; enrollmentDate: Date | null }
    >();
    for (const enrollment of enrollments) {
      enrollmentMap.set(enrollment.userId?.toString(), {
        completionPercentage: enrollment.percentCompleted ?? 0,
        enrollmentDate: enrollment.enrollmentDate ?? null,
      });
    }

    // Rolling 7-day effort per learner (Duolingo-style window) for the Active
    // league. Trailing window — switch to Monday-reset by changing `since`.
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const since = new Date(Date.now() - SEVEN_DAYS_MS);
    const effortMap =
      await this.progressRepository.getWeeklyEffortByCourseVersion(
        courseId,
        courseVersionId,
        since,
        cohortId,
      );

    // Earliest watch-activity per learner — a reliable "start" fallback when
    // enrollmentDate has been post-dated by a migration (which otherwise yields
    // 0-day completions).
    const firstActivityMap =
      await this.progressRepository.getFirstActivityByCourseVersion(
        courseId,
        courseVersionId,
        cohortId,
      );

    // Get user names for all enrolled students
    const userIds = enrollments.map(e => e.userId?.toString());
    const users = await this.userRepo.getUsersByIds(userIds);

    const userMap = new Map();
    for (const user of users) {
      if (user) {
        // Fall back to the email local-part when no name is on the profile,
        // so learners don't all show up as "Unknown User".
        const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim();
        const emailName = user.email ? user.email.split('@')[0] : '';
        userMap.set(user._id?.toString(), fullName || emailName || 'Unknown User');
      }
    }

    const MS_PER_DAY = 24 * 60 * 60 * 1000;

    // Dedupe duplicate progress docs per learner — the data can contain more
    // than one progress doc for the same user in a version, which otherwise
    // makes them appear multiple times. Prefer a completed doc so finishers
    // aren't lost to a stray in-progress duplicate.
    const progressByUser = new Map<string, IProgress>();
    for (const p of progressRecords) {
      const uid = p.userId?.toString();
      if (!uid) continue;
      const existing = progressByUser.get(uid);
      const pDone = !!(p.completed && p.completedAt);
      const exDone = !!(existing && existing.completed && existing.completedAt);
      if (!existing || (pDone && !exDone)) progressByUser.set(uid, p);
    }

    // Combine progress, enrollment and effort data, split into two leagues
    const finishers: LeaderboardEntry[] = [];
    const active: LeaderboardEntry[] = [];

    for (const progress of progressByUser.values()) {
      const id = progress.userId?.toString();
      const enrollment = enrollmentMap.get(id);
      const completionPercentage = Math.min(
        100,
        enrollment?.completionPercentage ?? 0,
      );
      // Use the finish timestamp regardless of the legacy `completed` flag.
      const completedAt = progress.completedAt ?? null;
      const enrollmentDate = enrollment?.enrollmentDate ?? null;
      const effort = effortMap.get(id) || { weeklyItems: 0, weeklyMinutes: 0 };

      // Completed (100%) => Finishers (horizontal). Everyone else => active list.
      // Don't require completedAt for league placement, so no completed learner
      // leaks into the "last 7 days" vertical list.
      const isFinisher = completionPercentage >= 100;

      // True start = earliest signal of starting. enrollmentDate can be
      // post-dated by migrations, so fall back to first watch-activity when it
      // is earlier (avoids bogus 0-day completions).
      const firstActivity = firstActivityMap.get(id) ?? null;
      let startDate = enrollmentDate;
      if (
        firstActivity &&
        (!startDate ||
          new Date(firstActivity).getTime() < new Date(startDate).getTime())
      ) {
        startDate = firstActivity;
      }

      // days-to-complete normalizes for different start dates
      const daysToComplete =
        isFinisher && completedAt && startDate
          ? Math.max(
              0,
              (new Date(completedAt).getTime() -
                new Date(startDate).getTime()) /
                MS_PER_DAY,
            )
          : null;

      const entry: LeaderboardEntry = {
        userId: id,
        userName: userMap.get(id) || 'Unknown User',
        completionPercentage,
        completedAt,
        enrollmentDate,
        weeklyItems: effort.weeklyItems,
        weeklyMinutes: Math.round(effort.weeklyMinutes),
        // keep 2 decimals so sub-day completions can render as hours
        daysToComplete:
          daysToComplete === null ? null : Math.round(daysToComplete * 100) / 100,
        league: isFinisher ? 'finishers' : 'active',
        rank: 0,
      };

      (isFinisher ? finishers : active).push(entry);
    }

    // Finishers: fastest (fewest days from their own enrollment) first.
    // Entries missing daysToComplete (old records w/o timestamps) go last.
    finishers.sort((a, b) => {
      if (a.daysToComplete === null && b.daysToComplete === null) {
        return 0;
      }
      if (a.daysToComplete === null) return 1;
      if (b.daysToComplete === null) return -1;
      if (a.daysToComplete !== b.daysToComplete) {
        return a.daysToComplete - b.daysToComplete;
      }
      // tie-break: earlier absolute completion first
      return (
        new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime()
      );
    });

    // Active: rolling-window effort first, then lifetime progress, then earlier start.
    active.sort((a, b) => {
      if (a.weeklyItems !== b.weeklyItems) {
        return b.weeklyItems - a.weeklyItems;
      }
      if (a.weeklyMinutes !== b.weeklyMinutes) {
        return b.weeklyMinutes - a.weeklyMinutes;
      }
      if (a.completionPercentage !== b.completionPercentage) {
        return b.completionPercentage - a.completionPercentage;
      }
      const aStart = a.enrollmentDate ? new Date(a.enrollmentDate).getTime() : 0;
      const bStart = b.enrollmentDate ? new Date(b.enrollmentDate).getTime() : 0;
      return aStart - bStart;
    });

    // Rank within each league (rank 1 per league)
    finishers.forEach((entry, index) => (entry.rank = index + 1));
    active.forEach((entry, index) => (entry.rank = index + 1));

    const myStats =
      finishers.find(e => e.userId === userId) ||
      active.find(e => e.userId === userId) ||
      null;

    // Paginate the Active league (the one that grows); finishers returned whole.
    const activeTotal = active.length;
    const activeTotalPages = Math.max(1, Math.ceil(activeTotal / limit));
    const startIndex = (page - 1) * limit;
    const activePage = active.slice(startIndex, startIndex + limit);

    return {
      finishers: { data: finishers, total: finishers.length },
      active: {
        data: activePage,
        total: activeTotal,
        totalPages: activeTotalPages,
        currentPage: page,
      },
      myStats,
    };
  }


  async getItemIdsUntilItem(
    courseVersionId: string,
    itemId: string,
  ): Promise<string[]> {
    if (!courseVersionId) {
      throw new BadRequestError('courseVersionId is required');
    }

    if (!itemId) {
      throw new BadRequestError('itemId is required');
    }

    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) {
      throw new NotFoundError(`Course version ${courseVersionId} not found`);
    }


    const collectedItemIds: string[] = [];
    let isItemFound = false;

    // Modules/sections/items are stored in insertion order, not display
    // order -- every other traversal in this codebase re-sorts by `order`
    // before walking the tree (see CourseVersionService.sortItemsByOrder
    // and its call sites). This one didn't, so after a drag-drop reorder
    // "items up to the current one" could silently include items that are
    // actually later in the course and exclude ones that are earlier,
    // corrupting the missed-item backfill below.
    // `order` is a required field on every module/section/item per the
    // schema, but legacy or partially-migrated documents can still lack it
    // at the DB level -- CourseVersionService.sortItemsByOrder (the
    // codebase's canonical sort for this same data) defends against that
    // with `a.order || ''` before comparing. Match that here so a missing
    // `order` degrades to "sorts first", not a crash.
    const sortedModules = [...courseVersion.modules].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    for (const module of sortedModules) {
      const sortedSections = [...module.sections].sort((a, b) =>
        (a.order || '').localeCompare(b.order || ''),
      );
      for (const section of sortedSections) {
        const itemGroupId = section.itemsGroupId;
        if (!itemGroupId) continue;

        const itemGroup = await this.itemRepo.readItemsGroup(
          itemGroupId.toString(),
        );
        if (!itemGroup || !itemGroup.items) continue;

        const sortedItems = [...itemGroup.items].sort((a, b) =>
          (a.order || '').localeCompare(b.order || ''),
        );
        for (const item of sortedItems) {
          if (!item._id) continue;

          const currentItemId = item._id.toString();
          collectedItemIds.push(currentItemId);

          if (currentItemId === itemId) {
            isItemFound = true;
            break;
          }
        }

        if (isItemFound) break;
      }

      if (isItemFound) break;
    }

    if (!isItemFound) {
      throw new NotFoundError(`Item ${itemId} not found in course version`);
    }

    return collectedItemIds;
  }

  async getAllItemIds(courseVersionId: string): Promise<string[]> {
    if (!courseVersionId) {
      throw new BadRequestError('courseVersionId is required');
    }

    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) {
      throw new NotFoundError(`Course version ${courseVersionId} not found`);
    }

    const allItemIds: string[] = [];

    // Same insertion-order-vs-display-order issue as getItemIdsUntilItem --
    // sort before walking so a drag-drop-reordered course still produces
    // its items in the order the student actually sees them.
    // Same missing-order defensiveness as getItemIdsUntilItem above --
    // matches CourseVersionService.sortItemsByOrder's `a.order || ''`
    // fallback instead of crashing on a legacy/malformed document.
    const sortedModules = [...courseVersion.modules].sort((a, b) =>
      (a.order || '').localeCompare(b.order || ''),
    );
    for (const module of sortedModules) {
      const sortedSections = [...module.sections].sort((a, b) =>
        (a.order || '').localeCompare(b.order || ''),
      );
      for (const section of sortedSections) {
        const itemGroupId = section.itemsGroupId;
        if (!itemGroupId) continue;

        const itemGroup = await this.itemRepo.readItemsGroup(
          itemGroupId.toString(),
        );
        if (!itemGroup || !itemGroup.items) continue;

        const sortedItems = [...itemGroup.items].sort((a, b) =>
          (a.order || '').localeCompare(b.order || ''),
        );
        for (const item of sortedItems) {
          if (item._id) {
            allItemIds.push(item._id.toString());
          }
        }
      }
    }

    return allItemIds;
  }

  /**
   * Item types whose "completion" cannot be inferred from watch-time alone —
   * they require a real learner-submitted artifact as the source of truth.
   * PROJECT items are only complete when a project_submissions doc exists;
   * a synthetic watchTime record must never stand in for that.
   */
  private static readonly SUBMISSION_GATED_TYPES: Set<string> = new Set([ItemType.PROJECT]);

  async getSubmissionGatedItemIds(courseVersionId: string): Promise<Set<string>> {
    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) return new Set();

    const gated = new Set<string>();
    for (const module of courseVersion.modules) {
      for (const section of module.sections) {
        const itemGroupId = section.itemsGroupId;
        if (!itemGroupId) continue;
        const itemGroup = await this.itemRepo.readItemsGroup(itemGroupId.toString());
        if (!itemGroup || !itemGroup.items) continue;
        for (const item of itemGroup.items) {
          if (item._id && ProgressService.SUBMISSION_GATED_TYPES.has(item.type)) {
            gated.add(item._id.toString());
          }
        }
      }
    }
    return gated;
  }

  async getModuleWiseProgress(
    userId: string,
    courseId: string,
    versionId: string,
    cohortId?: string
  ): Promise<
    Array<{
      moduleId: string;
      moduleName: string;
      totalItems: number;
      completedItems: number;
    }>
  > {
    // 1. Fetch course version + completed items in parallel
    const [courseVersion, completedItemIds] = await Promise.all([
      this.courseRepo.readVersion(versionId),
      this.progressRepository.getCompletedItems(userId, courseId, versionId, cohortId),
    ]);

    if (!courseVersion) {
      throw new NotFoundError('Course version not found');
    }


    const completedSet = new Set(completedItemIds.map(id => id.toString()));

    const moduleStats: Array<{
      moduleId: string;
      moduleName: string;
      totalItems: number;
      completedItems: number;
    }> = [];

    for (const module of courseVersion.modules || []) {
      let moduleItemIds: string[] = [];

      for (const section of module.sections || []) {
        if (!section.itemsGroupId) continue;

        const group = await this.itemRepo.readItemsGroup(
          section.itemsGroupId.toString(),
        );

        if (!group?.items) continue;

        for (const item of group.items) {
          if (item.isHidden) continue; // skip hidden items
          if (!resolveStrictMode(item, section, module).enabled) continue;
          moduleItemIds.push(item._id.toString());
        }
      }

      const totalItems = moduleItemIds.length;

      const completedItems = moduleItemIds.filter(id =>
        completedSet.has(id),
      ).length;

      moduleStats.push({
        moduleId: module.moduleId.toString(),
        moduleName: module.name,
        totalItems,
        completedItems,
      });
    }

    return moduleStats;
  }

  async recalculateStudentProgress(
    userId: string,
    courseId: string,
    versionId: string,
    cohortId?: string,
    session?: ClientSession,
  ): Promise<string> {
    if (!userId || !courseId || !versionId) {
      throw new BadRequestError('userId, courseId and versionId are required');
    }

    // 1. Fetch progress
    const progress = await this.progressRepository.findProgress(
      userId,
      courseId,
      versionId,
      cohortId,
      session,
    );

    if (!progress) {
      throw new NotFoundError('Progress not found for this user');
    }

    const currentItemId = progress.currentItem?.toString();
    if (!currentItemId) {
      throw new BadRequestError('Current item not found in progress');
    }

    // 2. Fetch required data's in parallel
    // session is threaded through the student-state reads (progress,
    // completed items, enrollment) so a caller running inside an open
    // transaction (stopItem, when a completion pushes past 99%) sees its own
    // not-yet-committed writes instead of racing ahead of them -- confirmed
    // live: without it, this recalculation is blind to the very item
    // completion that triggered it, and its unconditional write below then
    // overwrites the correct percentCompleted stopItem had just computed
    // with a stale, too-low value. courseRepo.readVersion reads course
    // structure, which nothing in this same transaction is concurrently
    // editing, so it's left as-is.
    const [completedItemIds, courseVersion, enrollment] = await Promise.all([
      this.progressRepository.getCompletedItems(userId, courseId, versionId, cohortId, session),
      this.courseRepo.readVersion(versionId),
      this.resolveEnrollment(userId, courseId, versionId, cohortId, session),
    ]);

    if (!courseVersion) {
      throw new NotFoundError('Course version not found');
    }

    if (!enrollment) {
      throw new NotFoundError('Enrollment not found');
    }

    // Guru Setu Progress Override
    if (isGuruSetuProgressCourse(courseId, versionId)) {
      const guruProgress = await this.calculateGuruSetuProgress(userId, versionId);
      await this.enrollmentRepo.updateProgressPercentById(
        enrollment._id!.toString(),
        guruProgress.percentCompleted,
        guruProgress.completedItemsCount,
        cohortId,
        session,
      );
      return 'Progress recalculated successfully';
    }

    let allRelevantItemIds: string[] = [];

    // If course is completed, we should check against ALL items, because currentItem reset to the start
    if (progress.completed) {
      allRelevantItemIds = await this.getAllItemIds(versionId);
    } else {
      if (currentItemId) {
        allRelevantItemIds = await this.getItemIdsUntilItem(
          versionId,
          currentItemId,
        );
      }
    }

    if (!allRelevantItemIds.length) {
      throw new NotFoundError('No items found for this course version');
    }

    const completedItemSet = new Set(completedItemIds);
    let missedItemIds = allRelevantItemIds.filter(
      itemId => !completedItemSet.has(itemId),
    );
    const hiddenItems = await this.progressRepository.getHiddenOrDeletedItems(versionId, session);
    const hiddenSet = new Set(hiddenItems.map(i => i.itemId.toString()));
    missedItemIds = missedItemIds.filter(itemId => !hiddenSet.has(itemId));
    // 3. Backfill missed watch-time records
    if (missedItemIds.length > 0) {
      await this.progressRepository.addBulkWatchTime(
        userId,
        courseId,
        versionId,
        missedItemIds,
        cohortId,
        session,
      );
    }



    ////////////////////////////////////// Handle if courVersion.totalItems if it is wrong ///////////////////////////////////////

    const completedItemCount = enrollment.completedItemsCount ?? 0;

    if (completedItemCount > 0 && courseVersion.totalItems != null) {
      if (completedItemCount > courseVersion.totalItems) {
        const actualTotalItemsCount = await this.itemRepo.CalculateTotalItemsCount(courseId, versionId);

        if (actualTotalItemsCount) {
          await this.courseRepo.updateTotalItemCount(versionId, actualTotalItemsCount);
          courseVersion.totalItems = actualTotalItemsCount;
        }

      }
    }
    //////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////


    // 4. Avoid recomputing totalItems if already stored
    const totalItemsCount =
      courseVersion.totalItems ??
      (await this.itemRepo.CalculateTotalItemsCount(courseId, versionId));

    const totalCompletedItemsCount =
      completedItemSet.size + missedItemIds.length;

    const normalizedTotalItemsCount = Math.max(
      totalItemsCount,
      totalCompletedItemsCount,
    );

    const percentCompleted =
      normalizedTotalItemsCount > 0
        ? Math.min(
          parseFloat(
            (
              (totalCompletedItemsCount / normalizedTotalItemsCount) *
              100
            ).toFixed(2),
          ),
          100,
        )
        : 0;

    // 5. Update enrollment progress
    await this.enrollmentRepo.updateProgressPercentById(
      enrollment._id!.toString(),
      percentCompleted,
      totalCompletedItemsCount,
      enrollment.cohort,
      session,
    );

    return 'Progress recalculated successfully';
  }

  async createBulkWatchiTimeDocs(
    courseId: string,
    versionId: string,
    userId?: string | null,
  ) {
    if (!courseId || !versionId) {
      throw new BadRequestError('courseId and versionId are required');
    }

    // const enrollments = await this.enrollmentRepo.getByCourseVersion(
    //   courseId,
    //   versionId,
    // );

    const enrollments = await this.enrollmentRepo.getEnrollmentsByFilters({
      courseId,
      courseVersionId: versionId,
      userId: userId ?? undefined,
    });

    if (!enrollments.length) {
      throw new NotFoundError('No enrollments found for this course version');
    }

    const enrolledUsersId = enrollments.map(e => e.userId.toString());

    const courseVersion = await this.courseRepo.readVersion(versionId);
    if (!courseVersion) {
      throw new NotFoundError('Course version not found');
    }

    const lastModule = courseVersion.modules.at(-1);
    if (!lastModule) {
      throw new BadRequestError('Course version has no modules');
    }

    const lastSection = lastModule.sections.at(-1);
    if (!lastSection) {
      throw new BadRequestError('Last module has no sections');
    }

    const lastItemGroupId = lastSection.itemsGroupId;
    if (!lastItemGroupId) {
      throw new BadRequestError('Last section has no item group');
    }

    const lastItemGroup = await this.itemRepo.readItemsGroup(
      lastItemGroupId.toString(),
    );

    if (!lastItemGroup || !lastItemGroup.items.length) {
      throw new NotFoundError('Last item group not found or empty');
    }

    const lastItem = lastItemGroup.items.at(-1);

    if (
      !lastItem ||
      (lastItem.type !== 'QUIZ' && lastItem.type !== 'FEEDBACK')
    ) {
      throw new BadRequestError(
        'Last item is not a quiz or feedback cannot determine completion',
      );
    }

    const quizId = lastItem._id!.toString();

    const allItemIds = await this.getAllItemIds(versionId);

    if (!allItemIds.length) {
      throw new NotFoundError('No items found for this course version');
    }

    // Computed once per course version, not once per user — this only
    // depends on versionId, so hoisting it out of the user loop avoids
    // re-walking the course structure for every enrolled student.
    const gatedItemIds = await this.getSubmissionGatedItemIds(versionId);

    for (const userId of enrolledUsersId) {
      let isProceed = true;
      if (lastItem.type == 'QUIZ') {
        const quizSubmission =
          await this.submissionRepository.getByQuizAndUserId(quizId, userId);
        const userQuizMetrics = await this.userQuizMetricsRepository.get(
          userId,
          quizId,
        );

        if (!userQuizMetrics || !quizSubmission) isProceed = false;
        // if (!quizSubmission) isProceed = false;
        if (
          quizSubmission?.gradingResult?.gradingStatus !== 'PASSED' &&
          userQuizMetrics?.remainingAttempts > 0 &&
          userQuizMetrics?.remainingAttempts !== -1
        )
          isProceed = false;
      } else if (lastItem.type == 'FEEDBACK') {
        const feedbackSubmission =
          await this.feedbackRepository.getByUserAndVersionId(
            userId,
            versionId,
          );
        if (!feedbackSubmission) isProceed = false;
      }
      if (!isProceed) {
        continue;
      }

      const completedItemIds = await this.progressRepository.getCompletedItems(
        userId,
        courseId,
        versionId,
      );

      const missedItemIds = allItemIds.filter(
        itemId => !completedItemIds.includes(itemId),
      );

      const eligibleMissedItemIds = missedItemIds.filter(
        itemId => !gatedItemIds.has(itemId),
      );

      console.log(`UserId: ${userId}`);
      console.log(`Missed Items:`, eligibleMissedItemIds);
      console.log(`Missed Items Count: ${eligibleMissedItemIds.length}`);
      console.log(`Completed Items length:`, completedItemIds.length);
      console.log(`Total Items length:`, allItemIds.length);

      if (!eligibleMissedItemIds.length) continue;

      await this.progressRepository.addBulkWatchTime(
        userId,
        courseId,
        versionId,
        eligibleMissedItemIds,
      );
    }
  }

  /////////////////////////////// TEMP SERVICE WITHOUT AUTH //////////////////////////////////

  async getLeaderboardNoAuth(
    courseId: string,
    courseVersionId: string,
    page?: number,
    limit?: number,
  ): Promise<GetLeaderboardResponse> {
    const key = `${courseId}:${courseVersionId}`;
    const board = await this.noAuthLeaderboardCache.getOrCompute(key, () =>
      this.buildLeaderboardNoAuth(courseId, courseVersionId, key),
    );

    const total = board.data.length;
    if (!limit) {
      return { ...board, total };
    }
    const start = ((page ?? 1) - 1) * limit;
    return { ...board, data: board.data.slice(start, start + limit), total };
  }

  private _noAuthLeaderboardCache?: NoAuthLeaderboardCache;

  private get noAuthLeaderboardCache(): NoAuthLeaderboardCache {
    return (this._noAuthLeaderboardCache ??= new NoAuthLeaderboardCache());
  }

  private async buildLeaderboardNoAuth(
    courseId: string,
    courseVersionId: string,
    key: string,
  ): Promise<NoAuthLeaderboard> {
    const course = await this.courseRepo.read(courseId);
    if (!course) {
      throw new BadRequestError(`Invalid courseId: ${courseId}`);
    }

    const courseVersion = await this.courseRepo.readVersion(courseVersionId);
    if (!courseVersion) {
      throw new BadRequestError(`Invalid courseVersionId: ${courseVersionId}`);
    }

    // Every active student in the version, across all cohorts — this is the
    // public, cohort-agnostic leaderboard. Only the fields used below are
    // loaded: whole documents for a large course exhausted the instance's
    // memory.
    const enrollments = await this.enrollmentRepo.getLeaderboardEnrollments(
      courseId,
      courseVersionId,
    );

    if (enrollments.length === 0) {
      throw new BadRequestError(
        `No enrollments found for course ${courseId} and version ${courseVersionId}`,
      );
    }

    // One row per student. A student enrolled in more than one cohort of the
    // version keeps their furthest enrollment.
    const enrollmentByUser = new Map<
      string,
      { completionPercentage: number; enrolledAt: Date | null }
    >();
    for (const enrollment of enrollments) {
      const userId = enrollment.userId?.toString();
      if (!userId) continue;
      const completionPercentage = Math.min(
        100,
        enrollment.percentCompleted ?? 0,
      );
      const existing = enrollmentByUser.get(userId);
      if (!existing || completionPercentage > existing.completionPercentage) {
        enrollmentByUser.set(userId, {
          completionPercentage,
          enrolledAt: enrollment.enrollmentDate ?? null,
        });
      }
    }

    // Finishers are not recalculated: a student at 100% with a completion
    // date keeps the row built when they first appeared as finished. Drop
    // any who are no longer enrolled at 100% so they are rebuilt below.
    const settledFinishers = this.noAuthLeaderboardCache.finishersFor(key);
    for (const userId of settledFinishers.keys()) {
      if (enrollmentByUser.get(userId)?.completionPercentage !== 100) {
        settledFinishers.delete(userId);
      }
    }

    const toLookUp = [...enrollmentByUser.keys()].filter(
      userId => !settledFinishers.has(userId),
    );
    const [completionRows, users] = await Promise.all([
      this.progressRepository.getCompletionForUsers(
        courseId,
        courseVersionId,
        toLookUp,
      ),
      this.userRepo.getNamesAndEmailsByIds(toLookUp),
    ]);

    if (toLookUp.length > 0 && users.length === 0 && settledFinishers.size === 0) {
      throw new BadRequestError(
        'No users found for the given course and version',
      );
    }

    // A student can have more than one progress row in a version; take the
    // earliest completion among them.
    const completedAtByUser = new Map<string, Date>();
    for (const row of completionRows) {
      if (!row.completed || !row.completedAt) continue;
      const previous = completedAtByUser.get(row.userId);
      if (!previous || new Date(row.completedAt) < new Date(previous)) {
        completedAtByUser.set(row.userId, row.completedAt);
      }
    }

    const userById = new Map<string, { name: string; email?: string }>();
    for (const user of users) {
      const fullName =
        `${user.firstName || ''} ${user.lastName || ''}`.trim() ||
        'Unknown User';
      userById.set(user._id, { name: fullName, email: user.email });
    }

    const rows: NoAuthLeaderboardRow[] = [];
    for (const [userId, enrollment] of enrollmentByUser) {
      const settled = settledFinishers.get(userId);
      if (settled) {
        rows.push(settled);
        continue;
      }

      const user = userById.get(userId);
      const completedAt = completedAtByUser.get(userId) ?? null;
      const row: NoAuthLeaderboardRow = {
        userId,
        userName: user?.name || 'Unknown User',
        email: user?.email || 'No email',
        completionPercentage: enrollment.completionPercentage,
        completedAtMs: completedAt ? new Date(completedAt).getTime() : null,
        completedAt: completedAt
          ? IST_DATE_TIME.format(new Date(completedAt))
          : 'Not completed yet',
        enrolledAt: enrollment.enrolledAt
          ? IST_DATE_TIME.format(new Date(enrollment.enrolledAt))
          : 'No enrollment date',
      };
      if (row.completionPercentage === 100 && row.completedAtMs !== null) {
        settledFinishers.set(userId, row);
      }
      rows.push(row);
    }

    // Progress % (highest first), then completion time (earliest first).
    // Sorts on the raw time: the display strings do not parse back to dates.
    rows.sort((a, b) => {
      if (a.completionPercentage !== b.completionPercentage) {
        return b.completionPercentage - a.completionPercentage;
      }
      if (a.completedAtMs !== null && b.completedAtMs !== null) {
        return a.completedAtMs - b.completedAtMs;
      }
      if (a.completedAtMs !== null) return -1;
      if (b.completedAtMs !== null) return 1;
      return 0;
    });

    return {
      course: course.name,
      version: courseVersion.version,
      data: rows.map((row, index) => ({
        rank: index + 1,
        userId: row.userId,
        userName: row.userName,
        email: row.email,
        completionPercentage: row.completionPercentage,
        completedAt: row.completedAt,
        enrolledAt: row.enrolledAt,
      })),
    };
  }

  // should be called after watchime record is ended for an item, to get the updated progress percentage
  async calculateProgressAndPercentage(enrollment: IEnrollment, session?: ClientSession): Promise<{ completedItemsCount: number, progressPercentage: number }> {

    if (!enrollment) {
      throw new BadRequestError('Enrollment details are required to calculate progress');
    }
    const courseVersion = await this.courseRepo.readVersion(
      enrollment.courseVersionId.toString(),
    );
    if (!courseVersion) {
      throw new NotFoundError('Course version not found');
    }

    const totalItemsCount =
      courseVersion.totalItems ??
      (await this.itemRepo.CalculateTotalItemsCount(
        enrollment.courseId.toString(),
        enrollment.courseVersionId.toString(),
      ));


    if (totalItemsCount === 0) {
      return { completedItemsCount: 0, progressPercentage: 0 };
    }

    const completedItemIds = await this.progressRepository.getCompletedItems(
      enrollment.userId.toString(),
      enrollment.courseId.toString(),
      enrollment.courseVersionId.toString(),
      enrollment.cohort,
      session,
    );

    const percentCompleted = parseFloat(
      ((completedItemIds?.length ?? 0) / totalItemsCount * 100).toFixed(2),
    );

    return { completedItemsCount: completedItemIds?.length ?? 0, progressPercentage: Math.min(percentCompleted, 100) };
  }
}

export { ProgressService };

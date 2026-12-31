import {
  parseFeedbackFields,
  summarizeAnswers,
} from '#courses/utils/feedbackFormFields.js';
import {StudyModeError} from '#courses/errors/StudyModeError.js';
import {ContentLockService} from './ContentLockService.js';
import { injectable, inject } from 'inversify';
import { ClientSession, ObjectId } from 'mongodb';
import {
  NotFoundError,
  InternalServerError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError
} from 'routing-controllers';
import { COURSES_TYPES } from '#courses/types.js';
import { CourseVersion } from '#courses/classes/transformers/CourseVersion.js';
import {
  ItemsGroup,
  ItemBase,
  ItemRef,
  Item,
} from '#courses/classes/transformers/Item.js';
import { Section } from '#courses/classes/transformers/Section.js';
import {
  CreateItemBody,
  UpdateItemBody,
  MoveItemBody,
  QuizDetailsPayloadValidator,
  CSVRow,
  CSVQuizQuestion,
  VideoOverallAnalytics,
  VideoUserAnalyticsQuery,
  VideoUserAnalytics,
  VideoUserAnalyticsResponse,
} from '#courses/classes/validators/ItemValidators.js';
import { calculateNewOrder } from '#courses/utils/calculateNewOrder.js';
import { BaseService } from '#root/shared/classes/BaseService.js';
import { ICourseRepository } from '#root/shared/database/interfaces/ICourseRepository.js';
import { IItemRepository } from '#root/shared/database/interfaces/IItemRepository.js';
import { MongoDatabase } from '#root/shared/database/providers/mongo/MongoDatabase.js';
import { GLOBAL_TYPES } from '#root/types.js';
import { Module } from '#courses/classes/transformers/Module.js';
import {
  EnrollmentRepository,
  IBaseItem,
  ICourseVersion,
  IDetectorSettings,
  IQuizDetails,
  ItemType,
  Priority,
  ProgressRepository,
  QuestionType,
  resolveProctoringDetectors,
  resolveModes,
  IResolvedStudyMode,
  IResolvedStrictMode,
  IModule,
} from '#root/shared/index.js';
import {locateItem} from '#courses/utils/locateItem.js';
import { USERS_TYPES } from '#root/modules/users/types.js';
import { ProgressService } from '#root/modules/users/services/ProgressService.js';
import { QUIZZES_TYPES } from '#root/modules/quizzes/types.js';
import {
  AttemptRepository,
  QuizRepository,
  UserQuizMetricsRepository,
} from '#root/modules/quizzes/repositories/index.js';
import { FeedbackRepository } from '#root/modules/quizzes/repositories/providers/mongodb/FeedbackRepository.js';
import { QuestionBankService } from '#root/modules/quizzes/services/QuestionBankService.js';
import { QuizService } from '#root/modules/quizzes/services/QuizService.js';
import { QuestionService } from '#root/modules/quizzes/services/QuestionService.js';
import { QuestionFactory } from '#root/modules/quizzes/classes/index.js';
import { QuestionProcessor } from '#root/modules/quizzes/question-processing/QuestionProcessor.js';
import { CourseSettingService, SETTING_TYPES, TimeSlotService } from '#root/modules/setting/index.js';
import {
  applySetting,
  assertEveryNodeHasAMode,
  resolvesToNoMode,
  Availability,
  availabilitySettings,
} from '#courses/utils/modeAvailability.js';

@injectable()
export class ItemService extends BaseService {
  constructor(
    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,
    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,
    @inject(USERS_TYPES.ProgressRepo)
    private readonly progressRepo: ProgressRepository,
    @inject(USERS_TYPES.ProgressService)
    private readonly progressService: ProgressService,
    @inject(USERS_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo: EnrollmentRepository,
    @inject(QUIZZES_TYPES.UserQuizMetricsRepo)
    private userQuizMetricsRepository: UserQuizMetricsRepository,
    @inject(QUIZZES_TYPES.QuizRepo)
    private quizRepository: QuizRepository,
    @inject(QUIZZES_TYPES.AttemptRepo)
    private attemptRepository: AttemptRepository,
    @inject(QUIZZES_TYPES.FeedbackRepo)
    private feedbackRepo: FeedbackRepository,
    @inject(GLOBAL_TYPES.Database)
    private readonly database: MongoDatabase,
    @inject(QUIZZES_TYPES.QuestionBankService)
    private readonly questionBankService: QuestionBankService,
    @inject(QUIZZES_TYPES.QuizService)
    private readonly quizService: QuizService,
    @inject(QUIZZES_TYPES.QuestionService)
    private readonly questionService: QuestionService,
    @inject(SETTING_TYPES.CourseSettingService)
    private readonly courseSettingService: CourseSettingService,
    @inject(SETTING_TYPES.TimeSlotService)
    private readonly timeSlotService: TimeSlotService,
    @inject(COURSES_TYPES.ContentLockService)
    private readonly contentLockService: ContentLockService,
  ) {
    super(database);
  }

  private async _getVersionModuleSectionAndItemsGroup(
    versionId: string,
    moduleId: string,
    sectionId: string,
    session?: ClientSession,
  ): Promise<{
    version: CourseVersion;
    module: Module;
    section: Section;
    itemsGroup: ItemsGroup;
  }> {
    const version = (await this.courseRepo.readVersion(
      versionId,
      session,
    )) as CourseVersion;
    if (!version) throw new NotFoundError(`Version ${versionId} not found.`);

    const module = version.modules.find(
      m => m.moduleId?.toString() === moduleId,
    );
    if (!module)
      throw new NotFoundError(
        `Module ${moduleId} not found in version ${versionId}.`,
      );

    const section = module.sections.find(
      s => s.sectionId?.toString() === sectionId,
    );
    if (!section)
      throw new NotFoundError(
        `Section ${sectionId} not found in module ${moduleId}.`,
      );
    const itemsGroup = await this.itemRepo.readItemsGroup(
      typeof section?.itemsGroupId === 'string' ? section.itemsGroupId : section.itemsGroupId.toString(),
      session,
    );
    if (!itemsGroup) {
      return {
        version,
        module,
        section,
        itemsGroup: { _id: section.itemsGroupId, items: [] } as ItemsGroup,
      };
    }

    return { version, module, section, itemsGroup };
  }

  private async _updateHierarchyAndVersion(
    version: CourseVersion,
    module: { updatedAt: Date },
    section: { updatedAt: Date },
    session?: ClientSession, // Pass session if version update is part of the transaction
  ): Promise<CourseVersion> {
    const now = new Date();
    section.updatedAt = now;
    module.updatedAt = now;
    version.updatedAt = now;

    return (await this.courseRepo.updateVersion(
      version._id.toString(),
      version,
      session,
    )) as CourseVersion; // Assuming version has _id
  }

  //Lets update this api with queue later
  public async createItem(
    versionId: string,
    moduleId: string,
    sectionId: string,
    body: CreateItemBody,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
            
      if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is archived and cannot be modified.");
      }
      // Step 1: Fetch and validate parent entities
      const { version, module, section, itemsGroup } =
        await this._getVersionModuleSectionAndItemsGroup(
          versionId,
          moduleId,
          sectionId,
          session,
        );
      // Check if any previous "learning item" exists before making the feedback form in the db
      if (body.type === ItemType.FEEDBACK) {
        const dbItemsGroup = await this.itemRepo.readItemsGroup(
          typeof section.itemsGroupId === 'string' ? section.itemsGroupId : section.itemsGroupId.toString(),
          session,
        );

        const sectionItems = dbItemsGroup?.items || [];

        if (sectionItems.length === 0) {
          throw new BadRequestError(
            'Feedback form cannot be the first item in a section',
          );
        }

        const lastItemRef = [...sectionItems]
          .sort((a, b) => a.order.localeCompare(b.order))
          .pop();

        const previousItem = await this.itemRepo.readItemById(
          lastItemRef._id.toString(),
          session,
        );

        const allowed = [ItemType.VIDEO, ItemType.QUIZ, ItemType.BLOG];

        // Skip validation for copied items
        if (!body.name.includes("copy") && !allowed.includes(previousItem.type)) {
          throw new BadRequestError(
            'Feedback can only be added after VIDEO, QUIZ, or BLOG items',
          );
        }
      }

      // Step 2: Create a new item instance
      const item = new ItemBase(body, itemsGroup.items);

      const courseId = version.courseId.toString();

      // Step 3: Run multiple async operations in parallel
      const [
        createdItemDetailsPersistenceResult,
        // totalItemsCountIfNeeded,
        enrollments,
      ] = await Promise.all([
        this.itemRepo.createItem(item.itemDetails, session),
        // version.totalItems
        //   ? Promise.resolve(null)
        //   : this.itemRepo.CalculateTotalItemsCount(
        //     courseId,
        //     version._id.toString(),
        //     session,
        //   ),
        this.enrollmentRepo.getByCourseVersion(courseId, versionId, session),
      ]);

      // Step 3a: Validate creation
      if (!createdItemDetailsPersistenceResult) {
        throw new InternalServerError(
          'Persistence of item-specific details failed in the repository.',
        );
      }
      createdItemDetailsPersistenceResult._id =
        createdItemDetailsPersistenceResult._id.toString();

      // Step 4: Update enrollment progress in bulk
      await this.progressService.updateEnrollmentProgressPercentBulk(
        enrollments,
        courseId,
        versionId,
        version.totalItems,
        session,
      );

      // Step 5: Add item to itemsGroup
      const newItemDB = new ItemRef(item);
      // newItemDB._id = newItemDB._id.toString();
      itemsGroup.items.push(newItemDB);
      itemsGroup.sectionId = new ObjectId(itemsGroup.sectionId);

      // Step 5b: Persist updated itemsGroup
      const updatedItemsGroupResult = await this.itemRepo.updateItemsGroup(
        section.itemsGroupId.toString(),
        itemsGroup,
        session,
      );

      // Step 3b: Update totalItems
      const { totalItems, itemCounts } =
        await this.itemRepo.calculateItemCountsForVersion(versionId, session);
      version.totalItems = totalItems;
      version.itemCounts = itemCounts;

      // Step 6: Update hierarchy timestamps
      const updatedVersion = await this._updateHierarchyAndVersion(
        {...version,
          courseId: new ObjectId(version.courseId),
          modules: (version.modules || []).map(module => ({
            ...module,
            moduleId: new ObjectId(module.moduleId),
            sections: (module.sections || []).map(section => ({
              ...section,
              sectionId: new ObjectId(section.sectionId),
              itemsGroupId: new ObjectId(section.itemsGroupId),
            })),
          })),
        },
        module,
        section,
        session,
      );

      return {
        itemsGroup: updatedItemsGroupResult,
        version: updatedVersion,
        createdItem: newItemDB,
      };
    });
  }

  private shuffleArray<T>(arr: T[]): T[] {
    const cloned = [...arr];

    for (let i = cloned.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cloned[i], cloned[j]] = [cloned[j], cloned[i]];
    }
    return cloned;
  }

  private groupItems(items: ItemRef[]): ItemRef[][] {
    const paired: ItemRef[][] = [];
    const singles: ItemRef[][] = [];
    const standaloneFeedback: ItemRef[][] = [];

    for (let i = 0; i < items.length; i++) {
      const current = items[i];
      const next = items[i + 1];

      // Pair: VIDEO + QUIZ / FEEDBACK
      if (
        current?.type === 'VIDEO' &&
        next &&
        (next.type === 'QUIZ' || next.type === 'FEEDBACK')
      ) {
        paired.push([current, next]);
        i++; 
        continue;
      }

      // Everything else → single
      singles.push([current]);
    }

    // Shuffle paired + singles together
    const mainGroups = this.shuffleArray([...paired, ...singles]);

    // Feedback always at end (can also shuffle internally if needed)
    const shuffledFeedback = this.shuffleArray(standaloneFeedback);

    return [...mainGroups, ...shuffledFeedback];
  }

  private shuffleItems(items: ItemRef[]): ItemRef[] {
    const grouped = this.groupItems(items);
    return grouped.flat();
  }

  private maybeShuffleItems(
    items: ItemRef[],
    shouldShuffle: boolean
  ): ItemRef[] {
    console.log("Should shuffle in mybeShuffleItems",shouldShuffle)
    if (!shouldShuffle) return items;
    return this.shuffleItems(items);
  }

  public async readAllItems(
    versionId: string,
    moduleId: string,
    sectionId: string,
    userId: string,
    cohortId?: string
  ): Promise<ItemRef[]> {
    const {itemsGroup, module, section} =
      await this._getVersionModuleSectionAndItemsGroup(
        versionId,
        moduleId,
        sectionId,
      );

    const course = await this.courseRepo.readVersion(versionId);
    if (!course) {
      throw new NotFoundError(`Course for version ${versionId} not found.`);
    }

    let user = await this.enrollmentRepo.getUserEnrollmentsByCourseVersion(
      userId,
      course.courseId.toString(),
      versionId,
      cohortId
    );

    // The enrollment row's cohortId may be null or differ from the course's
    // cohortId, which makes the strict cohort match miss an otherwise valid
    // enrollment. We're identifying the enrolled user here, not the cohort, so
    // retry cohort-agnostic before treating them as not enrolled (mirrors the
    // gate fix in #1081). Without this, the null `user` below crashed on
    // `user.role`, surfacing as "No items found" for every section.
    if (!user && cohortId) {
      user = await this.enrollmentRepo.getUserEnrollmentsByCourseVersion(
        userId,
        course.courseId.toString(),
        versionId,
      );
    }

    if (!user) {
      throw new NotFoundError(
        `User ${userId} is not enrolled in course version ${versionId}.`,
      );
    }

    // Only filter hidden items for students
    if (user.role === 'STUDENT') {
      itemsGroup.items = itemsGroup.items.filter(item => !item.isHidden);

      const [progress,shouldRandomize] = 
      await Promise.all([this.progressRepo.getUserProgressByVersionId(
        userId,
        versionId,
        cohortId
      ),this.courseSettingService.shouldRandomize(versionId)]);

      // If no progress yet, nothing is completed
      if (!progress) {
        itemsGroup.items = itemsGroup.items.map(item => ({
          ...item,
          isCompleted: false,
        }));
        return this.maybeShuffleItems(itemsGroup.items, shouldRandomize);
      }

      const currentModuleIndex = course.modules.findIndex(
        mod => mod.moduleId.toString() === progress.currentModule?.toString(),
      );

      const moduleIndex = course.modules.findIndex(
        mod => mod.moduleId.toString() === moduleId.toString(),
      );

      // Guard against invalid module indices
      if (currentModuleIndex === -1 || moduleIndex === -1) {
        return this.maybeShuffleItems(itemsGroup.items, shouldRandomize);
      }

      const completionEntries = await Promise.all(
        itemsGroup.items.map(async (item) => {
          const isCompleted = await this.progressRepo.isItemCompleted(
            userId,
            course.courseId.toString(),
            versionId,
            item._id.toString(),
            cohortId
          );

          return [item._id.toString(), isCompleted] as const;
        })
      );
      const completionMap = new Map<string, boolean>(completionEntries);

      itemsGroup.items = itemsGroup.items.map(item => ({
        ...item,
        // isCompleted: true,
        isCompleted: completionMap.get(item._id.toString()) ?? false
      }));
      return this.maybeShuffleItems(itemsGroup.items, shouldRandomize);

      // // All items completed if module is before current module
      // if (moduleIndex < currentModuleIndex) {
      //   itemsGroup.items = itemsGroup.items.map(item => ({
      //     ...item,
      //     isCompleted: true,
      //   }));
      //   return itemsGroup.items;
      // }

      // const currentSectionIndex = course.modules[
      //   currentModuleIndex
      // ]?.sections.findIndex(
      //   sec => sec.sectionId.toString() === progress.currentSection?.toString(),
      // );

      // const sectionIndex = course.modules[moduleIndex]?.sections.findIndex(
      //   sec => sec.sectionId.toString() === sectionId.toString(),
      // );

      // // Guard against invalid section indices
      // if (currentSectionIndex === -1 || sectionIndex === -1) {
      //   return itemsGroup.items;
      // }

      // // All items completed if section is before current section in same module
      // if (
      //   moduleIndex === currentModuleIndex &&
      //   sectionIndex < currentSectionIndex
      // ) {
      //   itemsGroup.items = itemsGroup.items.map(item => ({
      //     ...item,
      //     isCompleted: true,
      //   }));
      //   return itemsGroup.items;
      // }

      // const currentItemIndex = itemsGroup.items.findIndex(
      //   itm => itm._id.toString() === progress.currentItem?.toString(),
      // );

      // // If current item belongs to another section, nothing here is completed
      // if (currentItemIndex === -1) {
      //   return itemsGroup.items;
      // }

      // itemsGroup.items = itemsGroup.items.map((item, index) => {
      //   if (
      //     moduleIndex === currentModuleIndex &&
      //     sectionIndex === currentSectionIndex &&
      //     index < currentItemIndex
      //   ) {
      //     return {...item, isCompleted: true};
      //   }

      //   if (
      //     moduleIndex === currentModuleIndex &&
      //     sectionIndex === currentSectionIndex &&
      //     index === currentItemIndex
      //   ) {
      //     return {...item, isCompleted: progress.completed};
      //   }

      //   return {...item, isCompleted: false};
      // });
    }

    // Teachers see which items were saved in neither mode before the
    // at-least-one-mode rule existed, so they can fix them (design D2).
    for (const item of itemsGroup.items) {
      if (resolvesToNoMode(item, section, module, course.courseMode)) {
        Object.assign(item, {noModeAvailable: true});
      }
    }

    console.log(
      `[ItemService] About to return ${itemsGroup.items.length} items`,
    );
    console.log(`[ItemService] First item:`, itemsGroup.items[0]);

    return itemsGroup.items;
  }

  private async _isPreviousItemCompleted(
    courseVersion: ICourseVersion,
    moduleId: string,
    sectionId: string,
    itemId: string,
    userId: string,
    courseId: string,
    versionId: string,
    cohortId?: string
  ): Promise<boolean> {
    const previousItem = await this.progressService.getPreviousItemInSequence(courseVersion, moduleId, sectionId, itemId);
    // First item ?
    if (!previousItem) {
      return true;
    }
    const previousItemCompleted = await this.progressRepo.isItemCompleted(userId, courseId, versionId, previousItem.itemId, cohortId);
    return previousItemCompleted;
  }

  /**
   * Effective study-mode and strict-mode values for an item: the course mode
   * first, then its own ItemsGroup-ref setting, its section's and its
   * module's (see resolveModes). The item is placed on the server from its
   * ItemsGroup (locateItem), never from the request's module/section ids.
   * Both modes on, from `default` (or the course mode of `courseVersion`),
   * when the item can't be placed in a version.
   */
  private async _resolveItemModes(
    courseVersion: ICourseVersion | null | undefined,
    itemId: string,
  ): Promise<{studyMode: IResolvedStudyMode; strictMode: IResolvedStrictMode}> {
    const place = await locateItem(
      {itemRepo: this.itemRepo, courseRepo: this.courseRepo},
      itemId,
      courseVersion,
    );
    return resolveModes(
      place?.ref,
      place?.section,
      place?.module,
      (place?.version ?? courseVersion)?.courseMode,
    );
  }

  /**
   * `mode: 'study'` is a study-mode read (spec backend/study-mode): for a
   * student it refuses quizzes and items whose study mode resolves to
   * disallowed, and otherwise returns the item without the linear-progression
   * check and without moving the student's progress pointer. Without it the
   * read behaves exactly as before. Either way the response carries the
   * item's effective `studyMode`.
   */
  public async readItem(
    userId: string,
    versionId: string,
    itemId: string,
    courseId?: string,
    moduleId?: string,
    sectionId?: string,
    cohortId?: string,
    mode?: 'study',
  ) {
    

    // Fetch enrollment early
    let enrollment = await this.enrollmentRepo.findEnrollment(
      userId,
      courseId,
      versionId,
      cohortId
    );

    // Same cohortId-mismatch guard as readAllItems (#1081): a null or
    // different cohortId on the enrollment row must not read as "not enrolled"
    // when opening an item.
    if (!enrollment && cohortId) {
      enrollment = await this.enrollmentRepo.findEnrollment(
        userId,
        courseId,
        versionId,
      );
    }

    if (!enrollment) {
      throw new UnauthorizedError(
        'You are not enrolled in this course version',
      );
    }

    if (enrollment.status === 'INACTIVE') {
      throw new UnauthorizedError(
        'Your enrollment is inactive for this course version',
      );
    }
    const item = await this.itemRepo.readItem(versionId, itemId);

    // Non-students do not require progress checks
    if (enrollment.role !== 'STUDENT') {
      const {studyMode, strictMode} = await this._resolveItemModes(
        await this.courseRepo.readVersion(versionId),
        itemId,
      );
      return {
        ...item,
        _id: item._id.toString(),
        studyMode,
        strictMode,
      };
    }

    // Time-slot commitment gate: a student may load item content only during a
    // window they've booked (when the course has slot booking active). Enforced
    // here at the content chokepoint so it can't be bypassed by navigating
    // straight to the player or calling this endpoint directly. canStudentAccessCourse
    // short-circuits to allow when the feature is off / no slots configured.
    if (courseId) {
      const slotAccess = await this.timeSlotService.canStudentAccessCourse(
        userId,
        courseId,
        versionId,
        cohortId,
      );
      if (!slotAccess.canAccess) {
        throw new ForbiddenError(
          slotAccess.message ||
            'Course access is only allowed during your booked time slot.',
        );
      }
    }

    // Student should not see items it course Version is archived

    const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId);
      
    if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is inactive, you can't access items");
    }

    // An instructor's lock closes the lesson in strict and study mode, even if
    // the student finished it, so it comes before both of those rule sets. A
    // refused read moves nothing: the progress pointer only changes further down.
    await this.contentLockService.assertOpenForUser(userId, itemId);

    // Student-specific checks (parallelized)
    const [
      isItemAlreadyCompleted,
      isItemAlreadyAttempted,
      currentUserProgress,
      linearProgressionEnabled,
      courseVersion,
      courseSettings,
    ] = await Promise.all([
      this.progressRepo.isItemCompleted(userId, courseId, versionId, itemId, cohortId),
      this.progressRepo.isItemAttempted(userId, courseId, versionId, itemId, cohortId),
      this.progressRepo.findProgress(userId, courseId, versionId, cohortId),
      this.courseSettingService.isLinearProgressionEnabled(courseId, versionId),
      this.courseRepo.readVersion(versionId),
      this.courseSettingService.readCourseSettings(courseId, versionId),
    ]);

    // Item > module > universal (course-derived) — see resolveProctoringDetectors.
    const itemModule = courseVersion?.modules?.find(
      m => m.moduleId?.toString() === moduleId,
    );
    const resolvedProctoringDetectors = resolveProctoringDetectors(
      item as {proctoringDetectors?: IDetectorSettings[] | null},
      itemModule,
      courseSettings,
    );

    // // Enforce linear progression only when required
    // if (
    //   linearProgressionEnabled &&
    //   !isItemAlreadyAttempted &&
    //   currentUserProgress?.currentItem.toString() !== itemId
    // ) {
    //   const previousItemCompleted = await this._isPreviousItemCompleted(courseVersion, moduleId, sectionId, itemId, userId, courseId, versionId);
    //   if(!previousItemCompleted){
    //     throw new ForbiddenError(
    //       "You don't have permission to watch this item",
    //     );
    //   }
    // }

    // If linear progression is NOT enabled, allow normally

    const {studyMode, strictMode} = await this._resolveItemModes(
      courseVersion,
      itemId,
    );

    // A failed quiz in a linear course sends the student back to the video
    // before it, and they must watch it again before retaking the quiz
    // (ProgressService.isRewatchOfCurrentVideo). Reporting it as not watched
    // makes both web apps track that rewatch like a first viewing.
    const requiredRewatch =
      mode !== 'study' &&
      strictMode.enabled &&
      linearProgressionEnabled &&
      isItemAlreadyCompleted &&
      item.type === ItemType.VIDEO &&
      !currentUserProgress?.completed &&
      currentUserProgress?.currentItem?.toString() === itemId;

    const response = (
      isAlreadyWatched = isItemAlreadyCompleted && !requiredRewatch,
    ) => ({
      ...item,
      _id: item._id.toString(),
      isAlreadyWatched,
      proctoringDetectors: resolvedProctoringDetectors,
      studyMode,
      strictMode,
    });

    // Study mode: free viewing that never touches progress. Checked before
    // the linear-progression block, which a study read skips entirely --
    // including its progress-pointer update below.
    if (mode === 'study') {
      if (item.type === ItemType.QUIZ) {
        throw new StudyModeError(
          'STUDY_MODE_QUIZ',
          'Quizzes can only be taken in strict mode on a computer.',
        );
      }
      if (!studyMode.allowed) {
        throw new StudyModeError(
          'STUDY_MODE_DISABLED',
          `The instructor has disabled study mode for this ${studyMode.source}.`,
          studyMode.source,
        );
      }
      return response();
    }

    // Items removed from strict mode are open for exploration without linear
    // gating and without triggering strict-mode progress tracking.
    if (!strictMode.enabled) {
      return response(true);
    }

    // If linear progression is disabled, allow immediately
    if (!linearProgressionEnabled) return response();

    // If attempted items should bypass restriction, allow immediately
    if (isItemAlreadyAttempted) return response();

    const currentItemId = currentUserProgress?.currentItem?.toString();

    // 1) current item matches => allow
    if (currentItemId === itemId) return response();

    // 2) already completed => allow
    if (isItemAlreadyCompleted) return response(true);

    // 3) previous item completed => allow
    const previousItemCompleted = await this._isPreviousItemCompleted(
      courseVersion,
      moduleId,
      sectionId,
      itemId,
      userId,
      courseId,
      versionId,
      cohortId,
    );

    if (previousItemCompleted) {
      // If previous item is completed and current item is NOT already completed,
      // update progress to point to the newly accessed item and mark course as not completed
      if (!isItemAlreadyCompleted) {
        await this.progressRepo.updateProgress(
          userId,
          courseId,
          versionId,
          {
            currentItem: itemId,
            currentModule: moduleId,
            currentSection: sectionId,
            completed: false,
            ...(cohortId ? { cohortId } : {}),
          },
          cohortId
        );
      }
      return response();
    }

    // All checks failed => forbid
    throw new ForbiddenError("You don't have permission to watch this item");
    // return {
    //   ...item,
    //   _id: item._id.toString(),
    //   isAlreadyWatched: isItemAlreadyCompleted,
    // };
  }

  public async updateItem(
    versionId: string,
    itemId: string,
    body: UpdateItemBody,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      //  Run version and item fetch in parallel
      const [version, item] = await Promise.all([
        this.courseRepo.readVersion(versionId, session),
        this.itemRepo.readItem(versionId, itemId, session),
      ]);

      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      if (!item)
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );

      if (item.type !== body.type) {
        throw new InternalServerError(
          `Item type mismatch: expected ${item.type}, got ${body.type}.`,
        );
      }

      //  Update item first
      const result = await this.itemRepo.updateItem(
        itemId,
        { ...body, isOptional: body.isOptional || item.isOptional },
        session,
      );

      //  Run metrics update (if QUIZ) and version update in parallel
      version.updatedAt = new Date();

      const promises: Promise<any>[] = [
        this.courseRepo.updateVersion(versionId, version),
      ];

      if (body.type === 'QUIZ') {
        promises.push(this.bulkUpdateEnrolledUserQuizMetrics(itemId, result));
      }

      const [updatedVersion] = await Promise.all(promises);

      if (!updatedVersion) {
        throw new InternalServerError(
          'Failed to update version after item update',
        );
      }

      result._id = result._id.toString();
      return result;
    });
  }

  async bulkUpdateEnrolledUserQuizMetrics(
    quizId: string,
    quiz: any,
  ): Promise<{ updatedCount: number; totalCount: number }> {
    const BATCH_SIZE = 5000;
    const bulkOperations: any[] = [];
    let batchCount = 0;
    let updatedCount = 0;

    // Step 1: Get all user_quiz_metrics records
    const metrics = await this.userQuizMetricsRepository.getByQuizId(quizId);

    const totalCount = metrics.length; // total records
    console.log(
      `🔹 Found ${totalCount} user_quiz_metrics records for quiz ${quizId}`,
    );
    for (const metric of metrics) {
      try {
        if (metric.userId && metric.quizId) {
          // Step 2: Find latest attempt for this (userId, quizId)

          const attemptCount = await this.attemptRepository.countUserAttempts(
            metric.quizId.toString(),
            metric.userId.toString(),
          );

          if (!quiz && !quiz.details && !attemptCount) continue;

          // Step 3: Add to bulk operations
          bulkOperations.push({
            updateOne: {
              filter: { _id: new ObjectId(metric._id) },
              update: {
                $set: {
                  // latestAttemptId: latestAttempt?._id.toString(),
                  // latestAttemptStatus: 'ATTEMPTED',
                  remainingAttempts: quiz.details.maxAttempts - attemptCount,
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

  public async deleteItem(itemsGroupId: string, itemId: string) {
    return this._withTransaction(async session => {
      try {
        // Read Item
        const item = await this.itemRepo.readItemById(itemId, session);
        if (!item) throw new InternalServerError('Item not found');

        const version = await this.findVersion(itemsGroupId);
        
        const versionStatus=await this.courseRepo.getCourseVersionStatus(version._id.toString(),session);
      
        if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and items cannot be deleted.");
        }

        const itemsGroup = await this.itemRepo.readItemsGroup(itemsGroupId, session);
        const remainingItems = (itemsGroup?.items || []).filter((i: any) => !i.isDeleted);

        if (remainingItems.length === 1) {
          const activeModules = (version.modules || []).filter((m: any) => !m.isDeleted);

          for (const [moduleIndex, module] of activeModules.entries()) {
            const sections = (module.sections || []).filter((s: any) => !s.isDeleted);
            const sectionIndex = sections.findIndex((s: any) => s.itemsGroupId?.toString() === itemsGroupId);

            if (sectionIndex === -1) continue;

            const isLastModule = moduleIndex === activeModules.length - 1;
            const isLastSection = sectionIndex === sections.length - 1;

            if (!isLastModule && isLastSection) {
              throw new BadRequestError(
                'Cannot delete this item. It is the last item in this section, and the section must remain non-empty because a subsequent module exists.',
              );
            }

            if (!isLastSection) {
              throw new BadRequestError(
                'Cannot delete this item. It is the last item in this section, and the section must remain non-empty because subsequent sections exist in this module.',
              );
            }

            break;
          }
        }

        // Check item type
        if (item.type === 'FEEDBACK') {
          await this.feedbackRepo.deleteSubmissionsByFormId(itemId, session);
        }
        // Step 1: Delete item
        const deleted = await this.itemRepo.deleteItem(
          itemsGroupId,
          itemId,
          session,
        );
        if (!deleted) throw new InternalServerError('Item deletion failed');

        // Step 2: Fetch version

        const courseId = version.courseId.toString();
        const versionId = version._id.toString();

        // Step 3: Run in parallel: count total items, delete watch time, get enrollments
        const [_, enrollments] = await Promise.all([
          // this.itemRepo.CalculateTotalItemsCount(courseId, versionId, session),
          this.progressRepo.deleteWatchTimeByItemId(itemId, session),
          this.enrollmentRepo.getByCourseVersion(courseId, versionId, session),
        ]);

        const { totalItems, itemCounts } =
          await this.itemRepo.calculateItemCountsForVersion(versionId, session);
        version.totalItems = totalItems;
        version.itemCounts = itemCounts;

        // Step 4: Update progress for all users in parallel
        await this.progressService.updateEnrollmentProgressPercentBulk(
          enrollments,
          courseId,
          versionId,
          version.totalItems,
          session,
        );

        // Step 5: Update version
        const updatedVersion = await this.courseRepo.updateVersion(
          versionId,
          version,
          session,
        );
        if (!updatedVersion) {
          throw new InternalServerError(
            'Failed to update version after item deletion',
          );
        }

        deleted._id = deleted._id.toString();
        return { deletedItemId: itemId, itemsGroup: deleted };
      } catch (error) {
        throw new InternalServerError(
          `Failed to delete Item after / Error: ${error}`,
        );
      }
    });
  }

  public async moveItem(
    versionId: string,
    moduleId: string,
    sectionId: string,
    itemId: string,
    body: MoveItemBody,
  ) {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(versionId, session);
      if (versionStatus === "archived") {
        throw new ForbiddenError("This course version is archived and cannot be modified.");
      }
      
      const { afterItemId, beforeItemId } = body;
      if (!afterItemId && !beforeItemId) {
        throw new Error('Either afterItemId or beforeItemId is required');
      }

      const version = await this.courseRepo.readVersion(versionId, session);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      )!;
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      )!;
      const itemsGroup = await this.itemRepo.readItemsGroup(
        typeof section.itemsGroupId === 'string' ? section.itemsGroupId : section.itemsGroupId.toString(),
        session,
      );

      const sortedItems = itemsGroup.items.sort((a, b) =>
        a.order.localeCompare(b.order),
      );
      const newOrder = calculateNewOrder(
        sortedItems,
        '_id',
        afterItemId,
        beforeItemId,
      );
      const item = itemsGroup.items.find(i => i._id.toString() === itemId)!;
      item.order = newOrder;

      // Sort items by order after updating
      itemsGroup.items.sort((a, b) => a.order.localeCompare(b.order));

      section.updatedAt = new Date();
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      itemsGroup.items = itemsGroup.items.map(item => ({
        ...item,
        _id: new ObjectId(item._id.toString()),
      }));
      itemsGroup.sectionId = new ObjectId(itemsGroup.sectionId);

      const updatedItemsGroup = await this.itemRepo.updateItemsGroup(
        section.itemsGroupId.toString(),
        itemsGroup,
        session,
      );
      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
      );

      return { itemsGroup: updatedItemsGroup, version: updatedVersion };
    });
  }

  public async findVersion(itemGroupId: string): Promise<ICourseVersion> {
    const version = await this.courseRepo.findVersionByItemGroupId(itemGroupId);
    if (!version) {
      throw new NotFoundError(
        `Version for item group ${itemGroupId} not found`,
      );
    }
    return version;
  }

  /**
   * Get version and course information from an item ID
   * Combines findItemsGroupIdByItemId and findVersionByItemGroupId
   */
  public async getCourseAndVersionByItemId(itemId: string): Promise<{
    versionId: string;
    courseId: string;
  }> {
    return this._withTransaction(async session => {
      // Step 1: Find itemsGroup containing the item
      const itemsGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );
      if (!itemsGroup) {
        throw new NotFoundError(`ItemsGroup for item ${itemId} not found`);
      }
      const itemsGroupId = itemsGroup?._id?.toString();
      // Step 2: Find version using existing function
      const version = await this.courseRepo.findVersionByItemGroupId(
        itemsGroupId,
        session,
      );

      if (!version) {
        throw new NotFoundError(`Version for item ${itemId} not found`);
      }

      return {
        courseId: version.courseId.toString(),
        versionId: version._id.toString(),
      };
    });
  }

  public async getFeedbackSubmissions(
    courseId: string,
    itemId: string,
    search: string,
    page: number,
    limit: number,
    options: {
      userId?: string;
      cohortIds?: string[];
      history?: 'latest' | 'all';
    } = {},
  ) {
    return await this.feedbackRepo.getFeedbackSubmissionById(
      itemId,
      courseId,
      search,
      page,
      limit,
      options,
    );
  }

  /** The course version an item belongs to (for permission checks), or 404. */
  public async findItemVersionId(itemId: string): Promise<string> {
    const group = await this.itemRepo.findItemsGroupByItemId(itemId);
    const place = group
      ? await this.courseRepo.getItemGroupInfo(group._id)
      : null;
    if (!place) throw new NotFoundError('Item not found');
    return place.courseVersionId.toString();
  }

  /** Counts, averages and latest texts over each student's current answer. */
  public async getFeedbackSummary(
    courseId: string,
    itemId: string,
    cohortIds?: string[],
  ) {
    const [form, answers] = await Promise.all([
      this.feedbackRepo.getFormById(itemId),
      this.feedbackRepo.getCurrentAnswerDetails(itemId, courseId, cohortIds),
    ]);
    if (!form) throw new NotFoundError('Feedback form not found');
    const fields = parseFeedbackFields(
      (form as any).details?.jsonSchema,
      (form as any).details?.uiSchema,
    );
    return {
      total: answers.length,
      questions: summarizeAnswers(fields, answers),
    };
  }

  /**
   * Sets or clears this item's own study-mode setting (`null` = inherit from
   * its section/module). Stored on the item's ItemsGroup ref, like isHidden,
   * so section item lists carry it without loading every item document.
   */
  public async updateItemStudyMode(
    versionId: string,
    itemId: string,
    studyModeEnabled: boolean | null,
  ): Promise<{itemId: string; studyModeEnabled: boolean | null}> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be updated.',
        );
      }
      const itemsGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );
      const version = itemsGroup
        ? await this.courseRepo.readVersion(versionId, session)
        : null;
      // The item's group must belong to a section of this version, so an id
      // from another course can't be edited through this one's permissions.
      const inVersion = version?.modules?.some(m =>
        m.sections?.some(
          s => s.itemsGroupId?.toString() === itemsGroup._id?.toString(),
        ),
      );
      const ref = inVersion
        ? itemsGroup.items.find(i => i._id?.toString() === itemId)
        : undefined;
      if (!ref) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      if (studyModeEnabled === null) {
        delete ref.studyModeEnabled;
      } else {
        ref.studyModeEnabled = studyModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(
        this.itemRepo,
        version,
        session,
        itemsGroup,
      );
      await this.itemRepo.updateItemsGroup(
        itemsGroup._id.toString(),
        itemsGroup,
        session,
      );
      return {itemId, studyModeEnabled};
    });
  }

  /**
   * Sets or clears this item's own strict-mode setting (`null` = inherit from
   * its section/module). Stored on the item's ItemsGroup ref, like isHidden.
   * Updates version item counts and enrolled students' strict progress.
   */
  public async updateItemStrictMode(
    versionId: string,
    itemId: string,
    strictModeEnabled: boolean | null,
  ): Promise<{itemId: string; strictModeEnabled: boolean | null}> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be updated.',
        );
      }
      const itemsGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );
      const version = itemsGroup
        ? await this.courseRepo.readVersion(versionId, session)
        : null;
      const inVersion = version?.modules?.some(m =>
        m.sections?.some(
          s => s.itemsGroupId?.toString() === itemsGroup._id?.toString(),
        ),
      );
      const ref = inVersion
        ? itemsGroup.items.find(i => i._id?.toString() === itemId)
        : undefined;
      if (!ref || !version) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      if (strictModeEnabled === null) {
        delete ref.strictModeEnabled;
      } else {
        ref.strictModeEnabled = strictModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(
        this.itemRepo,
        version,
        session,
        itemsGroup,
      );
      await this.itemRepo.updateItemsGroup(
        itemsGroup._id.toString(),
        itemsGroup,
        session,
      );

      const {totalItems, itemCounts} =
        await this.itemRepo.calculateItemCountsForVersion(versionId, session);
      version.totalItems = totalItems;
      version.itemCounts = itemCounts;
      version.updatedAt = new Date();
      await this.courseRepo.updateVersion(versionId, version, session);

      const courseId = version.courseId.toString();
      const enrollments = await this.enrollmentRepo.getByCourseVersion(
        courseId,
        versionId,
        session,
      );
      await this.progressService.recomputeStrictEnrollmentProgress(
        enrollments,
        courseId,
        versionId,
        totalItems,
        session,
      );

      return {itemId, strictModeEnabled};
    });
  }

  /**
   * Sets both of this item's own mode settings from one "Available in" value
   * (design D2) in one transaction, after the at-least-one-mode check. Stored
   * on the item's ItemsGroup ref. Recomputes strict counts and progress when
   * the strict setting changes.
   */
  public async updateItemAvailability(
    versionId: string,
    itemId: string,
    mode: Availability,
  ): Promise<{
    itemId: string;
    studyModeEnabled: boolean | null;
    strictModeEnabled: boolean | null;
    before: {
      studyModeEnabled: boolean | null;
      strictModeEnabled: boolean | null;
    };
  }> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be updated.',
        );
      }
      const itemsGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );
      const version = itemsGroup
        ? await this.courseRepo.readVersion(versionId, session)
        : null;
      const inVersion = version?.modules?.some(m =>
        m.sections?.some(
          s => s.itemsGroupId?.toString() === itemsGroup._id?.toString(),
        ),
      );
      const ref = inVersion
        ? itemsGroup.items.find(i => i._id?.toString() === itemId)
        : undefined;
      if (!ref || !version) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      const before = {
        studyModeEnabled: ref.studyModeEnabled ?? null,
        strictModeEnabled: ref.strictModeEnabled ?? null,
      };
      const after = availabilitySettings(mode);
      applySetting(ref as any, 'studyModeEnabled', after.studyModeEnabled);
      applySetting(ref as any, 'strictModeEnabled', after.strictModeEnabled);
      await assertEveryNodeHasAMode(
        this.itemRepo,
        version,
        session,
        itemsGroup,
      );
      await this.itemRepo.updateItemsGroup(
        itemsGroup._id.toString(),
        itemsGroup,
        session,
      );

      if (before.strictModeEnabled !== after.strictModeEnabled) {
        const {totalItems, itemCounts} =
          await this.itemRepo.calculateItemCountsForVersion(versionId, session);
        version.totalItems = totalItems;
        version.itemCounts = itemCounts;
        version.updatedAt = new Date();
        await this.courseRepo.updateVersion(versionId, version, session);

        const courseId = version.courseId.toString();
        const enrollments = await this.enrollmentRepo.getByCourseVersion(
          courseId,
          versionId,
          session,
        );
        await this.progressService.recomputeStrictEnrollmentProgress(
          enrollments,
          courseId,
          versionId,
          totalItems,
          session,
        );
      }

      return {itemId, ...after, before};
    });
  }

  /**
   * Sets or clears this item's lock setting (`null` = inherit from its section
   * and module). Stored on the item's ItemsGroup ref, like isHidden.
   */
  public async updateItemLock(
    versionId: string,
    itemId: string,
    isLocked: boolean | null,
  ): Promise<{itemId: string; isLocked: boolean | null}> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be updated.',
        );
      }
      const itemsGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );
      const version = itemsGroup
        ? await this.courseRepo.readVersion(versionId, session)
        : null;
      // The item's group must belong to a section of this version, so an id
      // from another course can't be edited through this one's permissions.
      const inVersion = version?.modules?.some(m =>
        m.sections?.some(
          s => s.itemsGroupId?.toString() === itemsGroup._id?.toString(),
        ),
      );
      const ref = inVersion
        ? itemsGroup.items.find(i => i._id?.toString() === itemId)
        : undefined;
      if (!ref) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      if (isLocked === null) {
        delete ref.isLocked;
      } else {
        ref.isLocked = isLocked;
      }
      await this.itemRepo.updateItemsGroup(
        itemsGroup._id.toString(),
        itemsGroup,
        session,
      );
      return {itemId, isLocked};
    });
  }

  public async toggleItemVisibility(
    courseVersionId: string,
    itemId: string,
    hidden: boolean,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(courseVersionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      const itemGroup = await this.itemRepo.findItemsGroupByItemId(
        itemId,
        session,
      );

      if (!itemGroup) {
        throw new NotFoundError(`ItemsGroup for item ${itemId} not found`);
      }

      itemGroup.items.forEach(item => {
        if (item._id.toString() === itemId) {
          item.isHidden = hidden;
        }
      });

      await this.itemRepo.updateItemsGroup(
        itemGroup._id.toString(),
        itemGroup,
        session,
      );

      const item = await this.itemRepo.readItem(
        courseVersionId,
        itemId,
        session,
      );

      if (!item) throw new NotFoundError(`Item ${itemId} not found.`);

      item.isHidden = hidden;

      const updatedItem = await this.itemRepo.updateItemById(
        itemId,
        item,
        item.type,
        session,
      );

      if (!updatedItem) {
        throw new InternalServerError(`Failed to update item ${itemId}`);
      }

      const version = await this.courseRepo.readVersion(
        courseVersionId,
        session,
      );
      if (!version)
        throw new NotFoundError(`Version ${courseVersionId} not found.`);

      const { totalItems, itemCounts } =
        await this.itemRepo.calculateItemCountsForVersion(
          courseVersionId,
          session,
        );

      version.totalItems = totalItems;
      version.itemCounts = itemCounts;
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        courseVersionId,
        version,
        session,
      );

      await this.enrollmentRepo.setWatchTimeVisibility(
        [itemId],
        hidden,
        session,
      );

      if (hidden == true) {
        // next non hidden item
        const items = itemGroup.items;
        const currentIndex = items.findIndex(i => i._id.toString() === itemId);
        let nextItem = null;
        for (let i = currentIndex + 1; i < items.length; i++) {
          if (!items[i].isHidden) {
            nextItem = items[i];
            break;
          }
        }

        // fallback backward
        if (!nextItem) {
          for (let i = currentIndex - 1; i >= 0; i--) {
            if (!items[i].isHidden) {
              nextItem = items[i];
              break;
            }
          }
        }

        // update all progress documents matched by currentItemId to nextNonHiddenItemId
        if (nextItem) {
          await this.progressRepo.updateProgressByItemId(
            itemId,
            { currentItem: nextItem._id.toString() },
            session,
          );
        }
      }
    });
  }

  // Add to ItemService.ts

  public async updateItemOptionalStatus(
    versionId: string,
    itemId: string,
    isOptional: boolean,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
            
      if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is archived and cannot be updated.");
      }
      const versionIdObject = new ObjectId(versionId);
      // Get the item
      const item = await this.itemRepo.readItem(versionId, itemId, session);
      if (!item) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      // Update only the isOptional field but include the required type
      const updateData = {
        ...item,
        isOptional,
        type: item.type, // Include the item type which is required by updateItem
      };

      // Update the item with the required fields
      const result = await this.itemRepo.updateItem(
        itemId,
        updateData as any, // Still need any because of the details type mismatch
        session,
      );

      return result;
    });
  }

  /**
   * `detectors: null` clears this item's override back to "inherit the
   * module/course setting" -- see IItemRepository.updateItemProctoringOverride
   * for why this needs its own dedicated repository method rather than
   * reusing updateItem's generic field whitelist.
   */
  public async updateItemProctoringStatus(
    versionId: string,
    itemId: string,
    detectors: IDetectorSettings[] | null,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);

      if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is archived and cannot be updated.");
      }
      // Get the item (need its type to pick the right collection)
      const item = await this.itemRepo.readItem(versionId, itemId, session);
      if (!item) {
        throw new NotFoundError(
          `Item ${itemId} not found in version ${versionId}.`,
        );
      }

      const result = await this.itemRepo.updateItemProctoringOverride(
        itemId,
        item.type,
        detectors,
        session,
      );

      return result;
    });
  }

  private _convertTimeToSeconds(timeStr: string): number {
    if (!timeStr) return 0;
    const [minutes, seconds] = timeStr.split(':').map(Number);
    return minutes * 60 + (seconds || 0);
  }

  private _formatSecondsToHHMMSS(seconds: number): string {
    const hh = Math.floor(seconds / 3600);
    const mm = Math.floor((seconds % 3600) / 60);
    const ss = Math.floor(seconds % 60);
    return [
      hh.toString().padStart(2, '0'),
      mm.toString().padStart(2, '0'),
      ss.toString().padStart(2, '0'),
    ].join(':');
  }

  /**
   * Process CSV file and create video segments and quizzes
   */
  public async processCSVAndCreateItems(
    youtubeUrl: string,
    moduleId: string,
    sectionId: string,
    versionId: string,
    courseId: string,
    userId: string,
    data: CSVQuizQuestion[],
  ) {
    const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId);
      
    if(versionStatus==="archived"){
      throw new ForbiddenError("This course version is archived and cannot create items.");
    }
    if (!data || !Array.isArray(data)) {
      throw new Error('Invalid data: Expected an array of questions');
    }

    if (data.length === 0) {
      throw new Error('CSV file contains no data rows');
    }

    const normalizeKey = (key: string): string =>
      key.replace(/\s+/g, ' ').trim();

    const getRowValue = (
      row: any,
      ...possibleKeys: string[]
    ): string | undefined => {
      for (const key of possibleKeys) {
        if (row[key] !== undefined) return row[key];
        const rowKeys = Object.keys(row);
        const normalizedTarget = normalizeKey(key);
        const matchingKey = rowKeys.find(
          k => normalizeKey(k) === normalizedTarget,
        );
        if (matchingKey && row[matchingKey] !== undefined)
          return row[matchingKey];
      }
      return undefined;
    };

    const normalizedData = data.map(row => {
      const normalized: any = {};
      for (const [key, value] of Object.entries(row)) {
        normalized[normalizeKey(key)] = value;
      }
      return normalized as CSVQuizQuestion;
    });

    const firstRow = normalizedData[0];

    const requiredFields = ['Segment', 'Question', 'Correct Answer'];
    const missingFields = requiredFields.filter(field => !(field in firstRow));
    if (missingFields.length > 0) {
      throw new Error(
        `Missing required CSV columns: ${missingFields.join(
          ', ',
        )}. Available columns: ${Object.keys(firstRow).join(', ')}`,
      );
    }

    try {
      // Group questions by segment
      const segments = new Map<string, CSVQuizQuestion[]>();
      const seenSegments = new Set<string>();
      let currentSegment = '1';

      normalizedData.forEach((row, index) => {
        if (!row || typeof row !== 'object') {
          return;
        }

        // If Segment is empty, use the last seen segment
        const rawSegment = row['Segment']?.toString().trim();
        if (!row.Segment || rawSegment === '') {
          row.Segment = currentSegment;
        } else {
          currentSegment = rawSegment;
          row.Segment = currentSegment;
        }

        const segment = currentSegment;
        if (!segments.has(segment)) {
          segments.set(segment, []);
        }
        segments.get(segment)?.push(row);
        // Track unique segments for better error reporting
        if (!seenSegments.has(segment)) {
          seenSegments.add(segment);
        }
      });

      if (segments.size === 0) {
        throw new Error(
          'No valid segments found in the CSV. Please ensure your CSV has a "Segment" column with valid values.',
        );
      }

      // Process each segment
      let previousEndTime = 0;
      const segmentNumbers = Array.from(segments.keys()).sort(
        (a, b) => parseInt(a) - parseInt(b),
      );
      const createdItems = [];

      for (const segmentNumber of segmentNumbers) {
        const result = await this._withTransaction(async session => {
          const questions = segments.get(segmentNumber) || [];
          const segmentQuestions = questions.filter(
            q => q.Question && q['Correct Answer'],
          );

          // Get the first question's timestamp as the end time for the video segment
          const firstQuestion = segmentQuestions[0];

          let timestamp: string | undefined;
          if (firstQuestion) {
            timestamp =
              firstQuestion['Question Timestamp [mm:ss]'] ||
              firstQuestion['Question Timestamp  [mm:ss]'] ||
              firstQuestion['Question Timestamp [mm:ss]'] ||
              (Object.keys(firstQuestion).find(k => k.includes('Timestamp'))
                ? firstQuestion[
                Object.keys(firstQuestion).find(k =>
                  k.includes('Timestamp'),
                )!
                ]
                : undefined);
          }

          const timeCache = new Map<string, number>();

          const endTime = timestamp
            ? (timeCache.get(timestamp) ??
              timeCache
                .set(timestamp, this._convertTimeToSeconds(timestamp))
                .get(timestamp)!)
            : previousEndTime + 300;

          if (timestamp !== undefined && Number.isNaN(endTime)) {
            throw new Error(
              `Segment ${segmentNumber} has an invalid timestamp "${timestamp}". Expected "MM:SS" format.`,
            );
          }

          // A video segment's timestamp marks where its context ends, so segments
          // must be strictly increasing; otherwise this segment's video would
          // start after (or at) the point it's supposed to end.
          if (endTime <= previousEndTime) {
            throw new Error(
              `Segment ${segmentNumber}'s timestamp (${this._formatSecondsToHHMMSS(
                endTime,
              )}) must be after the previous segment's end time (${this._formatSecondsToHHMMSS(
                previousEndTime,
              )}). Segments must appear in increasing chronological order.`,
            );
          }

          // Create video item
          const videoItem = await this.createItem(
            versionId,
            moduleId,
            sectionId,
            {
              type: ItemType.VIDEO,
              name: `Video ${segmentNumber}`,
              description: `Video segment ${segmentNumber} from CSV upload`,
              videoDetails: {
                URL: youtubeUrl,
                startTime: this._formatSecondsToHHMMSS(previousEndTime),
                endTime: this._formatSecondsToHHMMSS(endTime),
                points: 1,
              },
            },
          );

          // Create quiz item
          const quizItem = await this.createItem(
            versionId,
            moduleId,
            sectionId,
            {
              type: ItemType.QUIZ,
              name: `Quiz - Segment ${segmentNumber}`,
              description: `Quiz for segment ${segmentNumber} from CSV upload`,
              quizDetails: {
                passThreshold: 0.5,
                maxAttempts: -1,
                quizType: 'NO_DEADLINE',
                releaseTime: new Date(),
                questionVisibility: 1,
                approximateTimeToComplete: '00:01:00',
                allowPartialGrading: true,
                allowHint: true,
                showCorrectAnswersAfterSubmission: true,
                showExplanationAfterSubmission: true,
                showScoreAfterSubmission: true,
                allowSkip: false,
                deadline: null,
              },
            },
          );

          // Create question bank
          const questionBank = await this.questionBankService.create({
            courseId: new ObjectId(courseId),
            courseVersionId: new ObjectId(versionId),
            title: `Question Bank - Segment ${segmentNumber}`,
            description: `Questions for segment ${segmentNumber} from CSV upload`,
            questions: [],
            tags: [],
            points: 5,
            createdAt: new Date(),
            updatedAt: new Date(),
          });

          // Add question bank to quiz
          await this.quizService.addQuestionBank(
            quizItem.createdItem._id.toString(),
            {
              bankId: questionBank,
              count: 3,
              tags: [],
            },
          );

          // Process questions
          for (const question of segmentQuestions) {
            // Index against the full, unfiltered A-D array so the letter in
            // "Correct Answer" always lines up with its own column, even when
            // an earlier option is blank.
            const allOptions = [
              {
                text: question['Option A'] || '',
                explanation: question['Expln-A'] || '',
              },
              {
                text: question['Option B'] || '',
                explanation: question['Expln-B'] || '',
              },
              {
                text: question['Option C'] || '',
                explanation: question['Expln-C'] || '',
              },
              {
                text: question['Option D'] || '',
                explanation: question['Expln-D'] || '',
              },
            ];

            const correctAnswer = question['Correct Answer']?.toUpperCase();
            const correctOptionIndex = correctAnswer
              ? correctAnswer.charCodeAt(0) - 65
              : -1;

            const correctOption =
              correctOptionIndex >= 0 && correctOptionIndex < allOptions.length
                ? allOptions[correctOptionIndex]
                : undefined;

            if (correctOption && correctOption.text) {
              const questionBody = {
                question: {
                  text: question.Question || '',
                  type: 'SELECT_ONE_IN_LOT' as QuestionType,
                  isParameterized: false,
                  parameters: [],
                  timeLimitSeconds: 60,
                  points: 5,
                  priority: 'MEDIUM' as Priority,
                  hint: question.Hint || '',
                },
                solution: {
                  correctLotItem: {
                    text: correctOption.text,
                    explaination:
                      correctOption.explanation || 'No explanation provided',
                  },
                  incorrectLotItems: allOptions
                    .filter((opt, i) => i !== correctOptionIndex && opt.text)
                    .map(opt => ({
                      text: opt.text,
                      explaination:
                        opt.explanation || 'No explanation provided',
                    })),
                },
              };
              const question2 = QuestionFactory.createQuestion(
                questionBody,
                userId,
              );
              const questionProcessor = new QuestionProcessor(question2);
              questionProcessor.validate();
              questionProcessor.render();

              const id = await this.questionService.create(question2);

              await this.questionBankService.addQuestion(questionBank, id);
            }
          }

          return {
            videoItem: videoItem.createdItem,
            quizItem: quizItem.createdItem,
            questionBankId: questionBank,
            questionCount: segmentQuestions.length,
            endTime,
          };
        });

        previousEndTime = result.endTime;
        createdItems.push(result);
      }

      return {
        success: true,
        message: 'Successfully processed CSV and created items',
        createdItems,
      };
    } catch (error) {
      throw new InternalServerError(
        `Failed to process CSV: ${error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }

  async getVideoAnalytics(
    courseId: string,
    versionId: string,
    videoId: string,
  ): Promise<VideoOverallAnalytics> {

    return await this._withTransaction(async session => {

      if (!ObjectId.isValid(videoId)) {
        throw new BadRequestError(`Invalid video ID: ${videoId}`);
      }
      if (!ObjectId.isValid(versionId)) {
        throw new BadRequestError(`Invalid version ID: ${versionId}`);
      }
      if (!ObjectId.isValid(courseId)) {
        throw new BadRequestError(`Invalid course ID: ${courseId}`);
      }

      const item = await this.itemRepo.readItem(versionId, videoId, session);
      if (!item) {
        throw new NotFoundError(`Video item ${videoId} not found in version ${versionId}.`);
      }

      if (item.type !== 'VIDEO') {
        throw new BadRequestError(`Item ${videoId} is not a video item.`);
      }

      const formatDuration = (start?: string, end?: string): string => {
        if (!end) return "00:00:00";

        const [sh = "0", sm = "0", ss = "0"] = (start || "00:00:00").split(":");
        const [eh = "0", em = "0", es = "0"] = end.split(":");

        const startSeconds =
          Number(sh) * 3600 + Number(sm) * 60 + Number(ss);

        const endSeconds =
          Number(eh) * 3600 + Number(em) * 60 + Number(es);

        const diff = Math.max(endSeconds - startSeconds, 0);

        const hours = Math.floor(diff / 3600);
        const minutes = Math.floor((diff % 3600) / 60);
        const seconds = diff % 60;

        const pad = (n: number) => String(n).padStart(2, "0");

        return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
      };

      const videoDuration = formatDuration(
        item.details?.startTime,
        item.details?.endTime
      );


      const watchTimeData = await this.progressRepo.getWatchTimeByItemId(
        videoId,
      );

      const averageVideoDurationSeconds =
        await this.getAverageCourseVideoDurationSeconds(versionId, session);
      const currentVideoDurationSeconds = this.getVideoDurationSeconds(item);
      const maxSecondsPerView = this.getVideoWatchCapSeconds(
        averageVideoDurationSeconds,
        currentVideoDurationSeconds,
      );

      const getCappedWatchSeconds = (startTime?: Date, endTime?: Date) => {
        if (!startTime || !endTime) return 0;

        const diffSeconds = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);

        if (!Number.isFinite(diffSeconds) || diffSeconds <= 0) return 0;

        return Math.min(diffSeconds, maxSecondsPerView);
      };

      const totalViews = watchTimeData.length;
      const uniqueUsers = new Set(watchTimeData.map(e => String(e.userId))).size || 1;
      const totalWatchSeconds = watchTimeData.reduce((sum, entry) => {
        return sum + getCappedWatchSeconds(entry.startTime, entry.endTime);
      }, 0);

      const averageViewsPerUser =
        Number((totalViews / uniqueUsers).toFixed(3));

      const averageWatchHoursPerUser =
        Number(((totalWatchSeconds / uniqueUsers) / 3600).toFixed(3));


      return {
        videoId,
        videoDuration,
        totalViews,
        totalWatchHours: totalWatchSeconds / 3600,
        averageViewsPerUser,
        averageWatchHoursPerUser,
      };
    })
  }


  async getVideoUserAnalytics(
    courseId: string,
    versionId: string,
    videoId: string,
    query: VideoUserAnalyticsQuery
  ): Promise<VideoUserAnalyticsResponse> {

    const { page = 1, limit = 12, search, sortBy = 'name', sortOrder = 'asc' } = query;
    const item = await this.itemRepo.readItem(versionId, videoId);
    const currentVideoDurationSeconds = this.getVideoDurationSeconds(item);
    const averageVideoDurationSeconds =
      await this.getAverageCourseVideoDurationSeconds(versionId);
    const maxSecondsPerView = this.getVideoWatchCapSeconds(
      averageVideoDurationSeconds,
      currentVideoDurationSeconds,
    );

    return await this.progressRepo.getVideoUserAnalytics(
      courseId,
      versionId,
      videoId,
      page,
      limit,
      search,
      sortBy,
      sortOrder,
      maxSecondsPerView,
    );
  }

  private parseDurationToSeconds(time?: string): number {
    if (!time) return 0;
    const parts = time.split(':').map(part => Number(part));
    if (parts.some(part => Number.isNaN(part) || part < 0)) return 0;

    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }

    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }

    if (parts.length === 1) {
      return parts[0];
    }

    return 0;
  }

  private getVideoDurationSeconds(videoItem: any): number {
    const startSeconds = this.parseDurationToSeconds(videoItem?.details?.startTime);
    const endSeconds = this.parseDurationToSeconds(videoItem?.details?.endTime);
    const durationSeconds = endSeconds - startSeconds;

    return durationSeconds > 0 ? durationSeconds : 0;
  }

  private getVideoWatchCapSeconds(
    averageVideoDurationSeconds: number,
    currentVideoDurationSeconds: number = 0,
  ): number {
    const DEFAULT_CAP_SECONDS = 10 * 60;
    const MAX_CAP_SECONDS = 4 * 60 * 60;

    const candidates = [
      Number.isFinite(averageVideoDurationSeconds) ? averageVideoDurationSeconds : 0,
      Number.isFinite(currentVideoDurationSeconds) ? currentVideoDurationSeconds : 0,
    ].filter(value => value > 0);

    if (!candidates.length) return DEFAULT_CAP_SECONDS;

    const baselineDurationSeconds = Math.max(...candidates);
    const dynamicCapSeconds = Math.round(baselineDurationSeconds * 2);
    return Math.max(DEFAULT_CAP_SECONDS, Math.min(dynamicCapSeconds, MAX_CAP_SECONDS));
  }

  private async getAverageCourseVideoDurationSeconds(
    versionId: string,
    session?: ClientSession,
  ): Promise<number> {
    const courseVersion = await this.courseRepo.readVersion(versionId, session);
    if (!courseVersion?.modules?.length) return 0;

    const itemsGroupIds = Array.from(
      new Set(
        courseVersion.modules.flatMap(module =>
          module.sections
            .map(section => section.itemsGroupId?.toString())
            .filter(Boolean),
        ),
      ),
    );

    if (!itemsGroupIds.length) return 0;

    const itemGroups = await Promise.all(
      itemsGroupIds.map(async groupId => {
        try {
          return await this.itemRepo.readItemsGroup(groupId, session);
        } catch {
          return null;
        }
      }),
    );

    const videoItemIds = Array.from(
      new Set(
        itemGroups
          .flatMap(group => group?.items || [])
          .filter(item => item?.type === ItemType.VIDEO)
          .map(item => item._id?.toString())
          .filter(Boolean),
      ),
    );

    if (!videoItemIds.length) return 0;

    const videoItems = await Promise.all(
      videoItemIds.map(async id => {
        try {
          return await this.itemRepo.readItem(versionId, id, session);
        } catch {
          return null;
        }
      }),
    );

    const durations = videoItems
      .filter(
        videoItem =>
          videoItem?.type === ItemType.VIDEO &&
          !videoItem?.isDeleted &&
          !videoItem?.isHidden,
      )
      .map(videoItem => this.getVideoDurationSeconds(videoItem))
      .filter(duration => duration > 0);

    if (!durations.length) return 0;

    const totalDuration = durations.reduce((sum, duration) => sum + duration, 0);
    return totalDuration / durations.length;
  }
}

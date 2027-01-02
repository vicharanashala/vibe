import { ObjectId } from 'mongodb';
import { ProctoringComponent } from '../database/index.js';
import { Type } from 'class-transformer';
import {
  IsOptional,
  IsInt,
  Min,
  IsString,
  IsIn,
  isString,
  IsEnum,
} from 'class-validator';
import { Priority } from './quiz.js';
import { Cohort } from '#root/modules/courses/classes/index.js';

export interface IUser {
  _id?: string | ObjectId | null;
  firebaseUID: string;
  email: string;
  firstName: string;
  lastName?: string;
  avatar?: string;
  gender?: string;
  country?: string;
  state?: string;
  city?: string;
  profileImage?: string;
  faceEmbedding?: number[];
  roles: 'admin' | 'user';
  /**
   * A passwordless identity created for a share-link recipient. They never
   * signed up, so they are excluded from the course's own analytics.
   */
  isShareLinkGuest?: boolean;
}

export type Versions = {
  version: string;
  id: ID;
};

export interface ICourse {
  _id?: string | ObjectId | null;
  name: string;
  description: string;
  versions: ID[];
  instructors: ID[];
  createdAt?: Date;
  updatedAt?: Date;
  isDeleted?: boolean;
  /**
   * A hidden holder for videos shared outside any course — one per instructor.
   * It exists only so a quick-shared video has somewhere to record watching;
   * it is never shown as a course of theirs.
   */
  isQuickShareContainer?: boolean;
}

export type ID = string | ObjectId | null;
export type courseVersionStatus = 'active' | 'archived';
/**
 * Which modes a course version is offered in. `strict` or `study` overrides
 * every module, section and item mode setting (kept but ignored); missing
 * reads as `both`.
 */
export type CourseMode = 'both' | 'strict' | 'study';
export const COURSE_MODES: readonly CourseMode[] = ['both', 'strict', 'study'];
export interface ICourseVersion {
  _id?: ID;
  courseId: ID;
  version: string;
  description: string;
  versionStatus?: courseVersionStatus;
  supportLink?: string;
  cohorts?: ID[];
  // Absent/null reads as 'both' — see resolveStudyMode/resolveStrictMode.
  courseMode?: CourseMode | null;
  modules: IModule[];
  totalItems?: number;
  itemCounts?: {
    VIDEO?: number;
    QUIZ?: number;
    BLOG?: number;
    PROJECT?: number;
    FEEDBACK?: number;
  };
  isDeleted?: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IModule {
  moduleId?: ID;
  name: string;
  description: string;
  order: string;
  isHidden: boolean;
  // Absent/null means "inherit the course's universal proctoring detector
  // list" — see resolveProctoringDetectors below.
  proctoringDetectors?: IDetectorSettings[] | null;
  // Absent/null means "inherit" — see resolveStudyMode below.
  studyModeEnabled?: boolean | null;
  // Absent/null means "inherit" (counts in strict mode) — see resolveStrictMode below.
  strictModeEnabled?: boolean | null;
  // Absent/null means "inherit" — see resolveContentLock below.
  isLocked?: boolean | null;
  sections: ISection[];
  isDeleted?: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ISection {
  sectionId?: ID;
  name: string;
  description: string;
  order: string;
  isHidden: boolean;
  // Absent/null means "inherit from the module" — see resolveStudyMode below.
  studyModeEnabled?: boolean | null;
  // Absent/null means "inherit from the module" — see resolveStrictMode below.
  strictModeEnabled?: boolean | null;
  // Absent/null means "inherit from the module" — see resolveContentLock below.
  isLocked?: boolean | null;
  itemsGroupId?: ID;
  isDeleted?: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IItemGroupInfo {
  courseVersionId: ID;
  moduleId: ID;
  moduleName: string;
  sectionId: ID;
  sectionName: string;
}

export interface IItemId {
  itemId: string;
  order: string;
  isLast: boolean;
}

export interface IItem {
  id?: string;
  name: string;
  description: string;
  createdAt: Date;
  type: 'VIDEO' | 'QUIZ' | 'BLOG';
  itemId: string;
  isDeleted?: boolean;
  deletedAt?: Date;
}

export interface IVideoItem {
  _id: string;
  url: string;
  name: string;
  description: string;
  startTime: number;
  endTime: number;
  points: number;
}

export interface IQuizItem {
  _id: string;
  questionVisibilityLimit: number;
  questionIds: string[];
}

export interface IBlogItem {
  _id: string;
  title: string;
  content: string;
  estimatedReadTimeInMinutes: number;
  tags: string[];
  points: number;
}

interface IQuestion {
  _id: string;
  questionText: string;
  questionType: 'SOL' | 'SML' | 'MTL' | 'OTL' | 'NAT' | 'DES';
  parameterized: boolean;
  parameters?: IQuestionParameter[];
  hintText: string;
  timeLimit: number;
  points: number;
  priority: Priority;
  metaDetails: IQuestionMetaDetails;
  createdAt: Date;
  updatedAt: Date;
}

interface IQuestionParameter {
  name: string;
  possibleValues: string[];
  type: 'number' | 'string';
}

export interface IQuestionMetaDetails {
  _id: string;
  creatorId: string;
  isStudentGenerated: boolean;
  isAIGenerated: boolean;
}

export interface IQuestionOptionsLot {
  _id: string;
  lotItems: IQuesionOptionsLotItem[];
}

export interface IQuesionOptionsLotItem {
  _id: string;
  itemText: string;
  explaination: string;
}

export interface ISOLQuestionSolution {
  lotItemId: string;
}

export interface ISMLQuesionSolution {
  lotItemIds: string[];
}

export interface IMTLQuestionSolution {
  matchings: IMTLQuestionMatching[];
}

export interface IMTLQuestionMatching {
  lotItemId: string[];
  explaination: string;
}

export interface IOTLQuestionSolution {
  orderings: IOTLQuestionOrdering[];
}

export interface IOTLQuestionOrdering {
  lotItemId: string;
  order: number;
}

export interface INATQuestionSolution {
  decimalPrecision: number;
  upperLimit: number;
  lowerLimit: number;
  value: number;
}

export interface IDESQuestionSolution {
  solutionText: string;
}

export interface ISOLQuestion extends IQuestion {
  questionType: 'SOL';
  lot: IQuestionOptionsLot;
  solution: ISOLQuestionSolution;
}

export interface ISMLQuestion extends IQuestion {
  questionType: 'SML';
  lots: IQuestionOptionsLot[];
  solution: ISMLQuesionSolution;
}

export interface IMTLQuestion extends IQuestion {
  questionType: 'MTL';
  solution: IMTLQuestionSolution;
}

export interface IOTLQuestion extends IQuestion {
  questionType: 'OTL';
  solution: IOTLQuestionSolution;
}

export interface INATQuestion extends IQuestion {
  questionType: 'NAT';
  solution: INATQuestionSolution;
}

export interface IDESQuestion extends IQuestion {
  questionType: 'DES';
  solution: IDESQuestionSolution;
}

export interface IQuizResponse {
  _id: string;
  quizItemId: string;
  studentId: string;
  questionsLength: number;
  graadingStatus: 'PENDING' | 'GRADED';
  submitted: boolean;
  questions: (
    | IQuizSOLQuestionResponse
    | IQuizSMLQuestionResponse
    | IQuizMTLQuestionResponse
    | IQuizOTLQuestionResponse
    | IQuizNATQuestionResponse
    | IQuizDESQuestionResponse
  )[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IQuizResponseItem {
  questionId: string;
  parameters: IQuestionParameter[];
  points: number;
  timeTaken: number;
}

export interface IQuizSOLQuestionResponse extends IQuizResponseItem {
  itemId: string;
}

export interface IQuizSMLQuestionResponse extends IQuizResponseItem {
  itemIds: string;
}

export interface IQuizMTLQuestionResponse extends IQuizResponseItem {
  matchings: Omit<IMTLQuestionMatching, 'explaination'>[];
}

export interface IQuizOTLQuestionResponse extends IQuizResponseItem {
  orderings: IOTLQuestionOrdering[];
}

export interface IQuizNATQuestionResponse extends IQuizResponseItem {
  value: number;
}

export interface IQuizDESQuestionResponse extends IQuizResponseItem {
  responseText: string;
}

export enum ItemType {
  VIDEO = 'VIDEO',
  QUIZ = 'QUIZ',
  BLOG = 'BLOG',
  PROJECT = 'PROJECT',
  FEEDBACK = 'FEEDBACK',
  REFLECTION = 'REFLECTION',
  CASE_STUDY = 'CASE_STUDY',
}

export interface IBaseItem {
  itemId?: ID;
  name: string;
  description: string;
  type: ItemType;
  order: string;
  itemDetails: IVideoDetails | IQuizDetails | IBlogDetails | IProjectDetails;
}

// Add minimal IProjectItemDetails interface for PROJECT type
export interface IProjectDetails {
  // Add fields as needed for project items, or leave empty if none
}

/**
 * Where a video item's media comes from.
 *
 * `YOUTUBE` is the original and only historical source, played through the
 * YouTube IFrame API. `GCS` is a video uploaded to ViBe and transcoded to HLS.
 */
export type VideoSource = 'YOUTUBE' | 'GCS';

/**
 * Resolve a video item's source, treating an absent value as YOUTUBE.
 *
 * Every video item written before uploads existed has no `source` field, so the
 * absent case *must* mean YouTube — that is what lets the feature ship without
 * migrating existing course content. Read the source through this helper rather
 * than testing the field, so the default lives in one place.
 */
export function resolveVideoSource(details?: {
  source?: VideoSource;
}): VideoSource {
  return details?.source ?? 'YOUTUBE';
}

/**
 * Resolve the effective detector list for a specific item, given the item's
 * own override, its module's override, and the course's universal detector
 * list.
 *
 * Most specific wins: item > module > universal. `null`/absent on the item
 * or module means "no explicit override here, check the next tier" — every
 * item/module written before this feature existed has no override at all,
 * so the fallback-to-universal case is exactly today's behavior. Read
 * proctoring status through this helper (and `isProctoringActive` /
 * `isDetectorEnabled` below) rather than testing the fields directly, so the
 * precedence lives in one place.
 *
 * Checks `!= null` (both `undefined` and `null`): a field that was genuinely
 * never set reads back from MongoDB as `null`, not `undefined` (the driver
 * serializes an absent-in-code optional field that way on insert), so
 * treating only `undefined` as "unset" would read every untouched
 * item/module as explicitly overridden to an empty list -- i.e. nothing
 * enabled -- rather than falling through to inherit.
 */
export function resolveProctoringDetectors(
  item: {proctoringDetectors?: IDetectorSettings[] | null} | undefined,
  courseModule: {proctoringDetectors?: IDetectorSettings[] | null} | undefined,
  courseSettings: {settings?: {proctors?: IProctoringSettings}} | undefined,
): IDetectorSettings[] {
  if (item?.proctoringDetectors != null) {
    return item.proctoringDetectors;
  }
  if (courseModule?.proctoringDetectors != null) {
    return courseModule.proctoringDetectors;
  }
  return courseSettings?.settings?.proctors?.detectors ?? [];
}

/** Which level of the course an item's effective study-mode value came from. */
export type StudyModeSource =
  | 'item'
  | 'section'
  | 'module'
  | 'course'
  | 'default';

export interface IResolvedStudyMode {
  allowed: boolean;
  source: StudyModeSource;
}

type StudyModeNode = {studyModeEnabled?: boolean | null} | undefined | null;

/**
 * Resolve whether study mode is allowed for an item, given the item's own
 * setting (stored on its ItemsGroup ref, like isHidden), its section's and
 * its module's, and the course version's course mode.
 *
 * A course mode of `strict` or `study` wins over everything (`source:
 * 'course'`). Otherwise the most specific level wins: item > section >
 * module. With nothing set anywhere, study mode is allowed (`source:
 * 'default'`), so every course created before this setting existed stays
 * fully open to study mode.
 *
 * Uses `!= null` for the same reason as resolveProctoringDetectors: a field
 * that was never set reads back from MongoDB as `null`.
 */
export function resolveStudyMode(
  item: StudyModeNode,
  section: StudyModeNode,
  courseModule: StudyModeNode,
  courseMode?: CourseMode | null,
): IResolvedStudyMode {
  if (courseMode === 'strict') return {allowed: false, source: 'course'};
  if (courseMode === 'study') return {allowed: true, source: 'course'};
  if (item?.studyModeEnabled != null) {
    return {allowed: item.studyModeEnabled, source: 'item'};
  }
  if (section?.studyModeEnabled != null) {
    return {allowed: section.studyModeEnabled, source: 'section'};
  }
  if (courseModule?.studyModeEnabled != null) {
    return {allowed: courseModule.studyModeEnabled, source: 'module'};
  }
  return {allowed: true, source: 'default'};
}

export type StrictModeSource =
  | 'item'
  | 'section'
  | 'module'
  | 'course'
  | 'default';

export interface IResolvedStrictMode {
  enabled: boolean;
  source: StrictModeSource;
}

type StrictModeNode = {strictModeEnabled?: boolean | null} | undefined | null;

/**
 * Resolve whether an item is included in strict mode (and its progress),
 * given the item's own setting (stored on its ItemsGroup ref, like isHidden),
 * its section's and its module's, and the course version's course mode.
 *
 * A course mode of `strict` or `study` wins over everything (`source:
 * 'course'`). Otherwise the most specific level wins: item > section >
 * module. With nothing set anywhere, strict mode is enabled (`source:
 * 'default'`), preserving existing behavior unless the instructor explicitly
 * removes an item/section/module from strict mode.
 */
export function resolveStrictMode(
  item: StrictModeNode,
  section: StrictModeNode,
  courseModule: StrictModeNode,
  courseMode?: CourseMode | null,
): IResolvedStrictMode {
  if (courseMode === 'strict') return {enabled: true, source: 'course'};
  if (courseMode === 'study') return {enabled: false, source: 'course'};
  if (item?.strictModeEnabled != null) {
    return {enabled: item.strictModeEnabled, source: 'item'};
  }
  if (section?.strictModeEnabled != null) {
    return {enabled: section.strictModeEnabled, source: 'section'};
  }
  if (courseModule?.strictModeEnabled != null) {
    return {enabled: courseModule.strictModeEnabled, source: 'module'};
  }
  return {enabled: true, source: 'default'};
}

export interface IResolvedModes {
  studyMode: IResolvedStudyMode;
  strictMode: IResolvedStrictMode;
}

type ModeNode = StudyModeNode & StrictModeNode;

/** Resolve both modes for an item at once (see the two resolvers above). */
export function resolveModes(
  item: ModeNode,
  section: ModeNode,
  courseModule: ModeNode,
  courseMode?: CourseMode | null,
): IResolvedModes {
  return {
    studyMode: resolveStudyMode(item, section, courseModule, courseMode),
    strictMode: resolveStrictMode(item, section, courseModule, courseMode),
  };
}

export type ContentLockSource = 'item' | 'section' | 'module' | 'default';

export interface IResolvedContentLock {
  locked: boolean;
  source: ContentLockSource;
}

type ContentLockNode = {isLocked?: boolean | null} | undefined | null;

/**
 * Resolve whether an item is locked for students, given the item's own setting
 * (stored on its ItemsGroup ref, like isHidden), its section's and its
 * module's. Most specific wins: item > section > module, so one lesson can stay
 * open inside a locked module. With nothing set the item is open, so all
 * content created before this setting stays open.
 */
export function resolveContentLock(
  item: ContentLockNode,
  section: ContentLockNode,
  courseModule: ContentLockNode,
): IResolvedContentLock {
  if (item?.isLocked != null) return {locked: item.isLocked, source: 'item'};
  if (section?.isLocked != null) {
    return {locked: section.isLocked, source: 'section'};
  }
  if (courseModule?.isLocked != null) {
    return {locked: courseModule.isLocked, source: 'module'};
  }
  return {locked: false, source: 'default'};
}

/**
 * Whether any detector in a resolved list is armed. Every course defaults
 * every detector to `enabled: false` on creation, so an empty/missing list
 * correctly resolves to "off" here — the same as today's behavior.
 */
export function isProctoringActive(detectors: IDetectorSettings[]): boolean {
  return detectors.some(d => d.settings?.enabled);
}

/**
 * Whether one specific detector is armed within a resolved list — for gates
 * that care about a single mechanism (e.g. FACE_RECOGNITION) rather than
 * "is anything proctored at all".
 */
export function isDetectorEnabled(
  detectors: IDetectorSettings[],
  name: ProctoringComponent,
): boolean {
  return detectors.find(d => d.detectorName === name)?.settings?.enabled ?? false;
}

export interface IVideoDetails {
  /**
   * Public video URL. Required for YOUTUBE, absent for GCS — an uploaded video
   * has no durable public URL, only time-boxed signed grants.
   */
  URL?: string;
  /** Absent means YOUTUBE; see resolveVideoSource. */
  source?: VideoSource;
  /** The uploaded video this item plays. Set only when source is GCS. */
  assetId?: ID;
  startTime: string;
  endTime: string;
  points: number;
}

export interface IQuestionBankRef {
  bankId: ID; // ObjectId as string
  count: number; // How many questions to pick
  difficulty?: string[]; // Optional filter
  tags?: string[]; // Optional filter
  type?: string; // Optional question type filter
}

export interface IQuizDetails {
  questionBankRefs: IQuestionBankRef[]; // question ids
  passThreshold: number; // 0-1
  maxAttempts: number; // Maximum number of attempts allowed
  quizType: 'DEADLINE' | 'NO_DEADLINE'; // Type of quiz
  releaseTime: Date; // Release time for the quiz
  questionVisibility: number; // Number of questions visible to the user at a time
  deadline?: Date; // Deadline for the quiz, only applicable for DEADLINE type
  approximateTimeToComplete: string; // Approximate time to complete in HH:MM:SS format
  allowPartialGrading: boolean; // If true, allows partial grading for questions
  allowHint: boolean; // If true, allows users to use hints for questions
  showCorrectAnswersAfterSubmission: boolean; // If true, shows correct answers after submission
  showExplanationAfterSubmission: boolean; // If true, shows explanation after submission
  showScoreAfterSubmission: boolean; // If true, shows score after submission
  allowSkip: boolean; // If true, allows users to skip quiz questions
}

export interface IQuizSettings {
  _id?: string | ObjectId;
  quizId: string | ObjectId;
  passThreshold: number; // 0-1
  maxAttempts: number; // Maximum number of attempts allowed
  quizType: 'DEADLINE' | 'NO_DEADLINE'; // Type of quiz
  releaseTime: Date; // Release time for the quiz
  questionVisibility: number; // Number of questions visible to the user at a time
  deadline?: Date; // Deadline for the quiz, only applicable for DEADLINE type
  approximateTimeToComplete: string; // Approximate time to complete in HH:MM:SS format
  allowPartialGrading: boolean; // If true, allows partial grading for questions
  allowHint: boolean; // If true, allows users to use hints for questions
  showCorrectAnswersAfterSubmission: boolean; // If true, shows correct answers after submission
  showExplanationAfterSubmission: boolean; // If true, shows explanation after submission
  showScoreAfterSubmission: boolean; // If true, shows score after submission
  allowSkip: boolean; // If true, allows users to skip quiz questions
}

export interface IBlogDetails {
  tags: string[];
  content: string;
  points: number;
  estimatedReadTimeInMinutes: number;
}

/**
 * A peer-reviewed reflection item: the student writes what they learned, and
 * peers score it anonymously. Carries no answer key or grading config — the
 * scoring lives entirely in the peerReviews module.
 */
export interface IReflectionDetails {
  /** Optional instructor prompt shown above the editor. */
  prompt?: string;
  /** Cap on how many peers may score one reflection. Defaults to 10. */
  maxReviewsPerReflection?: number;
  /** Reviews a student owes before their own score unlocks. Defaults to 10. */
  requiredReviewsToUnlock?: number;
  /** Reviews needed before an average is shown at all. Defaults to 3. */
  minReviewsToReveal?: number;
}

export interface ICaseStudyDetails {
  /** The case scenario/prompt shown to the learner (markdown). */
  bodyMarkdown?: string;
  /** Wins a response needs before it leaves the review pool (1-25). Defaults to 7. */
  reviewsRequired?: number;
  /** Comparisons each learner must judge (1-25). Defaults to 7. */
  picksRequired?: number;
  /** Consecutive losses before the author is prompted to revise (0-25, 0 disables). Defaults to 3. */
  weakStreakThreshold?: number;
}

export interface IFeedBackFormDetails {
  jsonSchema: Record<string, any>;
  uiSchema: Record<string, any>;
}

export type EnrollmentRole =
  | 'INSTRUCTOR'
  | 'STUDENT'
  | 'MANAGER'
  | 'TA'
  | 'STAFF';
export type EnrollmentStatus = 'ACTIVE' | 'INACTIVE';
export interface IEnrollment {
  _id?: string | ObjectId | null;
  userId: string | ObjectId;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  role: EnrollmentRole;
  status: EnrollmentStatus;
  cohort?: string;
  enrollmentDate: Date;
  percentCompleted: number;
  completedItemsCount?: number;
  /**
   * This enrollment exists only to give a share-link recipient access. It is
   * excluded from rosters and from the course's enrollment statistics, so
   * sharing a course never moves the numbers that describe enrolled learners.
   */
  isShareLinkGuest?: boolean;
  /**
   * The instructor's own enrollment into their hidden quick-share holder. It
   * is filtered out of their course lists and counts — the holder is not a
   * course they teach.
   */
  isQuickShareContainer?: boolean;
  assignedTimeSlots?: Array<{
    from: string; // HH:MM format in IST
    to: string; // HH:MM format in IST
  }>;
  // Extra committed hours granted to this student by an instructor, added on
  // top of the course's totalBudgetHours when enforcing the hours budget.
  commitmentExtraHours?: number;
  // A consumable pool of extra bookings an instructor has awarded this student.
  // Each booking made beyond the student's normal daily allowance draws one from
  // this pool; such bookings bypass the slot capacity cap and the hours budget.
  commitmentExtraBookings?: number;
  isDeleted?: boolean;
  deletedAt?: Date;
  unenrolledAt?: Date;
  hpPoints?: number;
  hasNewItemsAfterCompletion?: boolean;
  cohortId?: ID;
  // Staff-only (INSTRUCTOR/STAFF): the cohorts of this version the holder may
  // read and act on. Absent or empty means no cohort has been assigned yet,
  // which denies access rather than granting all — see resolveCohortScope.
  // Never set on a STUDENT row; a student's scope is their own `cohortId`.
  assignedCohortIds?: ID[];
  policyAcknowledgedAt?: Date;
  policyReacknowledgementRequired?: boolean;
  ethicsConsentSignedAt?: Date; // doubles as the "Date" on the consent form
  ethicsConsentSignature?: string; // the participant name the student typed
  ethicsConsentVersion?: string; // lets us force re-consent if the text changes
  ethicsAdditionalImageConsent?: boolean; // optional "use for future research" checkbox
  isEjected?: boolean;
  ejectionHistory?: Array<{
    ejectedAt: Date;
    ejectionReason: string;
    ejectedBy: string | ObjectId;
    policyId?: string | ObjectId;
    reinstatedAt?: Date;
    reinstatedBy?: string | ObjectId;
  }>;
}

export interface IProgress {
  _id?: string | ObjectId | null;
  userId: string | ObjectId;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  currentModule: string | ObjectId;
  currentSection: string | ObjectId;
  currentItem: string | ObjectId;
  completed: boolean;
  completedAt?: Date;
  cohort?: string;
  /**
   * Items an admin manually advanced this student past, without a genuine
   * completion — e.g. to unstick a student left permanently locked by a lost
   * stop call. Recorded so the gap is distinguishable from an item the
   * student never touched, rather than silently indistinguishable from one.
   * Deliberately never counted as completed anywhere completion is checked
   * (isItemCompleted/getCompletedItems only look at watchTime), so
   * percentCompleted does not claim the item was watched.
   */
  adminSkips?: IAdminSkip[];
}

export interface IAdminSkip {
  itemId: string | ObjectId;
  reason: string;
  skippedBy: string | ObjectId;
  skippedAt: Date;
}

export interface ICurrentProgressPath {
  module: { id: string; name: string } | null;
  section: { id: string; name: string } | null;
  item: { id: string; name: string; type: string } | null;
  message?: string;
}

export interface IWatchTime {
  _id?: string | ObjectId | null;
  userId: string | ObjectId;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  itemId: string | ObjectId;
  startTime: Date;
  endTime?: Date;
  lastSeenAt?: Date;
  cohortId?: ID;
  // Written by addBulkWatchTime for records the system fabricated rather than
  // measured, so they can be told apart from genuine watch sessions.
  isBulk?: boolean;
  // Set by the orphan recovery job once it has judged an abandoned session, so
  // a record that fails the watch-duration bar is not re-examined every run.
  recoveryAttemptedAt?: Date;
}

/**
 * Precomputed slice of a course version's enrollment statistics.
 *
 * Only average watch hours is stored. It is the one figure whose cost grows
 * with recorded watch-session volume rather than with roster size, so leaving
 * it in the request path made the teacher statistics panel slower as a course
 * accumulated viewing history. The enrollment counts beside it stay live —
 * they are served by an index and teachers check them for freshness the
 * moment someone joins.
 */
export interface ICourseVersionStats {
  _id?: string | ObjectId | null;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  averageWatchHoursPerUser: number;
  computedAt: Date;
}

export interface ICohort {
  _id?: string | ObjectId | null;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
  isPublic: boolean;
  isActive?: boolean;
  baseHp?: number;
  safeHp?: number;
  isDeleted?: boolean;
  isLegacy?: boolean;
}

export interface ICohortSettings {
  _id?: string | ObjectId | null;
  courseVersionId: string | ObjectId;
  cohortId: string | ObjectId;
  registrationsAutoApproved: boolean;
  autoapproval_emails: string[];
  autoApprovalMode?: 'EVERYONE' | 'LIST' | null;
}

export interface IUserActivityEvent {
  _id?: string | ObjectId | null;
  userId: string | ObjectId;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  videoId: ObjectId; // itemId from the system, stored as ObjectId
  cohortId?: string | ObjectId; // Optional cohortId from enrollment
  rewinds: number;
  fastForwards: number;
  rewindData: Array<{
    from: string; // HH:MM:SS format
    to: string; // HH:MM:SS format
    createdAt: Date;
  }>;
  fastForwardData: Array<{
    from: string; // HH:MM:SS format
    to: string; // HH:MM:SS format
    createdAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
  isDeleted?: boolean;
  deletedAt?: Date;
}

export enum InviteActionType {
  SIGNUP = 'SIGNUP',
  ENROLL = 'ENROLL',
  NOTIFY = 'NOTIFY',
}
export enum InviteStatusType {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  EXPIRED = 'EXPIRED',
}
export enum InviteType {
  SINGLE = 'SINGLE',
  BULK = 'BULK',
}
// Interface for Invite
export interface IInvite {
  _id?: string | ObjectId | null;
  email?: string;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  token: string;
  type: InviteType;
  usedount?: number;
  action: InviteActionType;
  Invitestatus: InviteStatusType;
  createdAt: Date;
  expiresAt: Date;
}
/**
 * How a share-link recipient watches.
 *
 * A person who was simply sent a video is not a learner working through a
 * course, so the sharer chooses per link whether ViBe's learner behaviours
 * apply. This never changes anything for enrolled learners.
 */
export enum ShareLinkViewingMode {
  /** Plain playback: no proctoring, no rollback, no linear gating. */
  PLAIN = 'PLAIN',
  /** The full ViBe experience, same as an enrolled learner. */
  PROCTORED = 'PROCTORED',
}

export enum ShareLinkEmailStatus {
  /** The sharer chose to hand the link over themselves. */
  NOT_SENT = 'NOT_SENT',
  SENT = 'SENT',
  FAILED = 'FAILED',
}

export enum ShareLinkStatus {
  ACTIVE = 'ACTIVE',
  OPENED = 'OPENED',
  EXPIRED = 'EXPIRED',
  REVOKED = 'REVOKED',
}

/**
 * A per-recipient link to an existing course version.
 *
 * Unlike an invite, opening one never asks the recipient to sign up: the token
 * itself carries their identity, and the first open binds it to a guest user so
 * every watch-time, progress and activity record lands under a real userId.
 */
export interface IShareLink {
  _id?: string | ObjectId | null;
  token: string;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  cohortId?: string | ObjectId;
  /** The video the link was generated for, when it was shared from one. */
  itemId?: string | ObjectId;
  recipientName: string;
  recipientEmail: string;
  createdBy: string | ObjectId;
  /** Guest user the token was bound to on first open. */
  guestUserId?: string | ObjectId;
  viewingMode: ShareLinkViewingMode;
  status: ShareLinkStatus;
  emailStatus: ShareLinkEmailStatus;
  emailedAt?: Date;
  openCount: number;
  createdAt: Date;
  expiresAt: Date;
  firstOpenedAt?: Date;
  lastOpenedAt?: Date;
  revokedAt?: Date;
}

// Interface for proctoring settings.
/*export interface IProctoringSettings {
  components: ProctoringComponent[];
}*/

export interface IDetectorOptions {
  enabled: boolean;
  options?: Record<string, any>;
}

export interface IDetectorSettings {
  detectorName: ProctoringComponent;
  settings: IDetectorOptions;
}

export interface IProctoringSettings {
  detectors: IDetectorSettings[];
}

// Common settings interface for both user and course settings.
export interface IRegistrationSettings {
  _id?: ID;
  label: string;
  type:
  | 'TEXT'
  | 'TEXTAREA'
  | 'EMAIL'
  | 'TEL'
  | 'DATE'
  | 'NUMBER'
  | 'URL'
  | 'SELECT';
  isDefault: boolean;
  required: boolean;
  options?: string[];
}

export interface ITimeSlot {
  from: string; // HH:MM format in IST
  to: string; // HH:MM format in IST
  studentIds: string[]; // Array of student user IDs
  maxStudents?: number; // Maximum number of students allowed in this timeslot
}

// How a slot booking was obtained.
export enum SlotBookingKind {
  BASE = 'BASE', // part of the student's daily base allowance
  BONUS = 'BONUS', // earned by fully using a prior booking (Phase 3)
}

// Lifecycle of a single booking, evaluated at the window's end.
export enum SlotBookingStatus {
  BOOKED = 'BOOKED', // reserved, window not yet evaluated
  FULFILLED = 'FULFILLED', // student was active for >= the required share of the window (Phase 3)
  UNFULFILLED = 'UNFULFILLED', // window passed without being fully used (Phase 3)
  CANCELLED = 'CANCELLED', // released by the student (re-book) or removed by the instructor
}

/**
 * A single per-day commitment: a student booking one recurring time window of a
 * course for a specific date (IST). Replaces the flat enrollment.assignedTimeSlots
 * array — each booking is its own document with a lifecycle, so we can track
 * fulfillment, bonuses, and an hours budget in later phases.
 */
export interface ISlotBooking {
  _id?: ID;
  userId: ID;
  enrollmentId: ID;
  courseId: ID;
  courseVersionId: ID;
  cohortId?: ID;
  date: string; // YYYY-MM-DD in IST — the study day this booking applies to
  bookedOnDate?: string; // YYYY-MM-DD IST — the calendar day the booking was MADE (drives the per-day allowance, which is counted per booking-day, not per study day)
  from: string; // HH:MM IST
  to: string; // HH:MM IST
  overnight: boolean; // window crosses midnight (from > to)
  kind: SlotBookingKind;
  status: SlotBookingStatus;
  hoursReserved: number; // window length in hours, charged to the course budget (Phase 2)
  activePct?: number; // share of the window the student was active (set at fulfillment, Phase 3)
  fulfilledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  isDeleted?: boolean;
}

export interface ISettings {
  proctors: IProctoringSettings;
  linearProgressionEnabled: boolean;
  seekForwardEnabled: boolean;
  /** Students may send feedback forms in study mode (phones use study mode). Default true. */
  studyModeFeedback?: boolean;
  hpSystem?: boolean;
  isPublic?: boolean;
  baseHp?: number;
  randomizeItems?: boolean;
  crowdsourcedQuestionSubmissionEnabled?: boolean;
  caseStudiesEnabled?: boolean;
  caseStudyStrictUnlockEnabled?: boolean;
  caseStudyWeakStreakThreshold?: number;
  // registration_settings?: IRegistrationSettings[];
  registration?: {
    jsonSchema?: any;
    uiSchema?: any;
    isActive?: boolean;
    registrationsAutoApproved?: boolean;
    autoapproval_emails?: string[];
    autoApprovalMode?: 'EVERYONE' | 'LIST' | null;
    cohortSettings?: ObjectId[];
  };
  timeslots?: {
    isActive: boolean;
    slots: ITimeSlot[];
    // Capacity planning (Option A): the single knob ops sets — the total number
    // of students the backend is provisioned to serve at once. Each slot's
    // maxStudents is DERIVED from this at config time (not hand-set):
    //   perSlotCap = floor(targetConcurrentStudents × capacityHeadroomFactor
    //                      ÷ maxOverlappingWindows)
    // so the sum of caps over any set of overlapping windows stays within the
    // provisioned budget. Undefined = no capacity-derived cap (slots fall back
    // to any manually-set maxStudents, else unlimited).
    targetConcurrentStudents?: number;
    // Fraction of targetConcurrentStudents actually offered as bookable seats,
    // reserving headroom for the booking rush, slot-boundary pile-up, non-slot
    // and cron traffic, and per-student cost variance. Default 0.7.
    capacityHeadroomFactor?: number;
    // How many base bookings a student gets per day (default 1). Bonuses add on
    // top via fulfillment (Phase 3) when bonusOnFulfillment is enabled.
    dailyBaseAllowance?: number;
    // Phase 3 (fulfillment): the share of a booked window a student must be
    // active for the booking to count as FULFILLED (default 90). Evaluated at
    // the window's end from watchTime pings.
    fulfillmentThresholdPct?: number;
    // Phase 3 (bonus): when true, each window the student FULFILLS today raises
    // that calendar day's booking allowance by one (a BONUS booking). Bonuses
    // expire daily because the allowance is recomputed per booking-day. Default
    // false — fulfillment is still recorded, but grants no extra bookings.
    bonusOnFulfillment?: boolean;
    // Total committed hours a student may book across this course (their hours
    // budget). Bookings consume their `hoursReserved` against it; undefined =
    // unlimited. Equals the sum of categoryBudgetHours × hoursFactor.
    totalBudgetHours?: number;
    // Optional multiplier applied to the summed category hours (default 1).
    hoursFactor?: number;
    // Instructor's estimated TOTAL hours for all items of each category together
    // (e.g. all videos ~10h, all quizzes ~3h, the project 2h). Summed to compute
    // totalBudgetHours. Captured when the feature is enabled.
    categoryBudgetHours?: {
      VIDEO?: number;
      QUIZ?: number;
      BLOG?: number;
      PROJECT?: number;
      FEEDBACK?: number;
    };
    // Legacy (pre-2026-06-17): per-item minute estimates × item counts. Kept for
    // reading old settings; no longer written. Superseded by categoryBudgetHours.
    categoryTimeEstimatesMinutes?: {
      VIDEO?: number;
      QUIZ?: number;
      BLOG?: number;
      PROJECT?: number;
      FEEDBACK?: number;
    };
  };
  // When a student completes this course version, automatically create an
  // exclusive invite to the configured follow-up course.
  followUpInvite?: {
    enabled: boolean;
    courseId?: string | ObjectId; // target (follow-up) course
    courseVersionId?: string | ObjectId; // target course version
    cohortId?: string | ObjectId; // optional cohort in the target course
    role?: EnrollmentRole; // defaults to 'STUDENT'
  };
  // jsonSchema?: any;
  // uiSchema?: any;
}

// Interface for user-specific settings.
export interface IUserSetting {
  _id?: string | ObjectId | null;
  studentId: string | ObjectId;
  courseVersionId: string | ObjectId;
  courseId: string | ObjectId;
  settings: ISettings;
}

// Interface for course-specific settings.
export interface ICourseSetting {
  courseVersionId: string | ObjectId;
  courseId: string | ObjectId;
  settings: ISettings;
}

export enum SortOrder {
  ASC = 'asc',
  DESC = 'desc',
}

export interface SortOptions {
  field: string;
  order: SortOrder;
}

export class PaginationQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit: number = 10;
}

export class PaginationWithSortQuery extends PaginationQuery {
  @IsOptional()
  @IsString()
  sortField?: string;

  @IsOptional()
  @IsEnum(SortOrder)
  sortOrder?: SortOrder = SortOrder.DESC;
}

export class EnrollmentFilterQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit: number = 10;

  @IsOptional()
  @IsString()
  search: string = '';

  @IsString()
  @IsIn(['STUDENT', 'INSTRUCTOR', 'MANAGER', 'TA', 'STAFF'])
  role: EnrollmentRole;

  @IsOptional()
  @IsString()
  courseVersionId?: string;

  @IsOptional()
  @IsIn(['active', 'archived'])
  tab?: courseVersionStatus = 'active';

  @IsOptional()
  @IsString()
  cohortId?: string;
}

export class EnrollmentsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit: number = 10;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['name', 'enrollmentDate', 'progress', 'unenrolledAt'])
  sortBy: 'name' | 'enrollmentDate' | 'progress' | 'unenrolledAt' =
    'enrollmentDate';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';

  @IsOptional()
  @IsIn(['STUDENT', 'OTHER'])
  filter?: 'STUDENT' | 'OTHER';

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  statusTab: 'ACTIVE' | 'INACTIVE' = 'ACTIVE';

  @IsOptional()
  @IsString()
  cohort?: string;
}

export class BulkEnrollmentsQuery {
  @IsOptional()
  @IsString()
  courseId?: string;

  @IsOptional()
  @IsString()
  versionId?: string;

  @IsOptional()
  @IsString()
  userId?: string;
}

export interface IUserAnomaly {
  _id?: string | ObjectId | null;
  userId: string | ObjectId;
  courseId: string | ObjectId;
  courseVersionId: string | ObjectId;
  moduleId?: string | ObjectId;
  sectionId?: string | ObjectId;
  itemId?: string | ObjectId;
  anomalyType: string;
}

export interface AuthenticatedUserEnrollements {
  courseId: string;
  versionId: string;
  role: 'STUDENT' | 'INSTRUCTOR' | 'MANAGER' | 'TA' | 'STAFF';
  /** Absent on older enrollments, which count as active. */
  status?: EnrollmentStatus;
  /**
   * Cohorts this enrollment confines the caller to.
   *
   * `null` means the role is not cohort-scoped and may read the whole version
   * (MANAGER, TA, and legacy students whose enrollment predates cohorts).
   * An empty array means the role *is* scoped but nothing has been assigned —
   * that reads as "no cohorts", not "all cohorts".
   */
  cohortIds: string[] | null;
}

export interface AuthenticatedUser {
  userId: string;
  globalRole: 'admin' | 'user';
  enrollments: AuthenticatedUserEnrollements[];
}

// export interface ICourseRegistration {
//   _id?: string | ObjectId;
//   courseId: string;
//   versionId: string;
//   userId: string;
//   detail: {
//     name: string;
//     email: string;
//     mobile: string;
//     gender: 'MALE' | 'FEMALE' | 'OTHERS';
//     city: string;
//     state: string;
//     category: 'GENERAL' | 'OBC' | 'SE' | 'ST' | 'OTHERS';
//     university: string;
//   };
//   status: 'PENDING' | 'APPROVED' | 'REJECTED';
//   createdAt?: Date;
//   updatedAt?: Date;
// }

export interface ICohortResponse {
  _id: ID;
  name: string;
}
export interface ICourseRegistration {
  _id?: string | ObjectId;
  courseId: ID;
  versionId: ID;
  userId: ID;
  detail: Record<string, any>;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  cohortId?: ID;
  cohort?: ICohort;
  cohortName?: string;
  read?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface TranscriptResponse {
  segmentNumber: number;
  timestamp: string;
  questions: TranscriptQuestion[];
}

export interface TranscriptQuestion {
  sno: number;
  question: string;
  hint: string;
  options: TranscriptOptions;
  explanations: TranscriptExplanations;
  correctAnswer: string;
}

export interface TranscriptOptions {
  A: string;
  B: string;
  C: string;
  D: string;
}

export interface TranscriptExplanations {
  A: string;
  B: string;
  C: string;
  D: string;
}

export enum AnnouncementType {
  GENERAL = 'GENERAL',
  VERSION_SPECIFIC = 'VERSION_SPECIFIC',
  COURSE_SPECIFIC = 'COURSE_SPECIFIC',
  COHORT_SPECIFIC = 'COHORT_SPECIFIC',
}

export interface IAnnouncementAttachment {
  fileName: string;
  fileUrl: string;
  fileType: string;
}

export interface IAnnouncement {
  _id?: ID;
  title: string;
  content: string;
  type: AnnouncementType;
  courseId?: ID;
  courseVersionId?: ID;
  courseName?: string;
  courseVersionName?: string;
  instructorId: ID;
  instructorName: string;
  instructorFirebaseUid?: string;
  attachments?: IAnnouncementAttachment[];
  isHidden: boolean;
  isDeleted?: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  cohortId?: ID;
  cohortName?: string;
}

// export type AuditCategory =
//   | "COURSE"
//   | "COURSE_VERSION"
//   | "MODULE"
//   | "SECTION"
//   | "ITEM"
//   | "QUIZ"
//   | "QUESTION"
//   | "QUESTION_BANK"
//   | "FLAGS"
//   | "ENROLLMENT"
//   | "REGISTRATION"
//   | "INVITE"
//   | "COURSE_SETTINGS"
//   | "REPORT"
//   | "PROGRESS";

// export type AuditAction =
//   // course
//   | "COURSE_CREATE"
//   | "COURSE_UPDATE"
//   | "COURSE_DELETE"

//   // course version
//   | "COURSE_VERSION_CREATE"
//   | "COURSE_VERSION_UPDATE"
//   | "COURSE_VERSION_DELETE"
//   | "COURSE_VERSION_CLONE"

//   // structure changes
//   | "MODULE_ADD"
//   | "MODULE_UPDATE"
//   | "MODULE_DELETE"
//   | "MODULE_HIDE"
//   | "MODULE_REORDER"

//   | "SECTION_ADD"
//   | "SECTION_UPDATE"
//   | "SECTION_DELETE"
//   | "SECTION_HIDE"
//   | "SECTION_REORDER"

//   | "ITEM_ADD"
//   | "ITEM_UPDATE"
//   | "ITEM_DELETE"
//   | "ITEM_HIDE"
//   | "ITEM_REORDER"
//   | "ITEM_MAKE_OPTIONAL"

//   // quiz/question/bank
//   | "QUESTION_ADD"
//   | "QUESTION_UPDATE"
//   | "QUESTION_DELETE"
//   | "QUESTION_BANK_CREATE"
//   | "QUESTION_BANK_UPDATE"
//   | "QUESTION_BANK_DELETE"

//   // flags
//   | "FLAG_STATUS_UPDATE"

//   // enrollment/progress
//   | "ENROLLMENT_REMOVE"
//   | "ENROLLMENT_REMOVE_INSTRUCTOR"
//   | "ENROLLMENT_REMOVE_STUDENT"
//   | "PROGRESS_RESET"
//   | "PROGRESS_RECALCULATE"

//   // registration
//   | "REGISTRATION_APPROVE"
//   | "REGISTRATION_REJECT"
//   | "REGISTRATION_FORM_UPDATE"

//   // invites
//   | "INVITE_SEND_SINGLE"
//   | "INVITE_SEND_BULK"
//   | "INVITE_RESEND"
//   | "INVITE_REMOVE"

//   // settings
//   | "COURSE_SETTINGS_UPDATE"

//   // exports/reports/downloads
//   | "DOWNLOAD_PROJECT_SUBMISSIONS"
//   | "DOWNLOAD_QUIZ_SUBMISSIONS"
//   | "DOWNLOAD_QUIZ_REPORT";

// export interface InstructorAuditTrail {

//   category: AuditCategory;
//   action: AuditAction;
//   actor: ObjectId;
//   context: {
//     courseId?: ObjectId;
//     courseVersionId?: ObjectId;

//     moduleId?: ObjectId;
//     sectionId?: ObjectId;
//     itemId?: ObjectId;

//     // for quiz/question changes
//     quizId?: ObjectId;
//     questionId?: ObjectId;
//     questionBankId?: ObjectId;

//     // for flags/enrollment/invite/registration
//     flagId?: ObjectId;
//     enrollmentId?: ObjectId;
//     registrationId?: ObjectId;
//     inviteId?: ObjectId;

//     // any additional identifiers
//     relatedIds?: Record<string, ObjectId | string>;
//   };

//     changes: {
//     // "before" and "after" should be partial snapshots, not entire documents (avoid huge payloads)
//     before?: Record<string, any>;
//     after?: Record<string, any>;
//      },

//     outcome: {
//     status: "SUCCESS" | "FAILED" | "PARTIAL";
//     errorCode?: string;
//     errorMessage?: string;      // keep short- avoid stack traces
//   };

//     source?: "DASHBOARD" | "COURSE"
//   createdAt: Date;

// }

// export interface IAuditTrail {
//  itemId: string | ObjectId | null;
//  action: string;
// }

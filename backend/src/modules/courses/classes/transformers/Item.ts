import { calculateNewOrder } from '#courses/utils/calculateNewOrder.js';

import { Expose, Transform, Type } from 'class-transformer';
import { ObjectId } from 'mongodb';

import {
  ObjectIdToString,
  StringToObjectId,
} from '#root/shared/constants/transformerConstants.js';
import {
  ID,
  ItemType,
  IQuizDetails,
  IVideoDetails,
  IBlogDetails,
  IFeedBackFormDetails,
  IReflectionDetails,
  ICaseStudyDetails,
  IDetectorSettings,
} from '#root/shared/interfaces/models.js';

export type Item = QuizItem | VideoItem | BlogItem | ProjectItem;

class QuizItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  isOptional?: boolean = false;

  // Absent/null means "inherit the effective module/course proctoring
  // detector list" — see resolveProctoringDetectors in
  // shared/interfaces/models.ts. Deliberately no default value here, unlike
  // isOptional: defaulting this to an empty array would make every existing
  // item explicitly opt out of proctoring instead of inheriting.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  description: string;

  @Expose()
  type: ItemType = ItemType.QUIZ;

  @Expose()
  details?: IQuizDetails;

  @Expose()
  isDeleted?: boolean;

  @Expose()
  deletedAt?: Date;

  @Expose()
  isHidden: boolean;

  constructor(
    name: string,
    description: string,
    details: IQuizDetails,
    _id: ID,
  ) {
    this._id = _id;
    this.type = ItemType.QUIZ;
    this.name = name;
    this.description = description;
    this.details = details;
    this.isDeleted = false;
    this.deletedAt = undefined;
  }
}

class VideoItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  isOptional?: boolean = false;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  description: string;

  @Expose()
  type: ItemType = ItemType.VIDEO;

  @Expose()
  details?: IVideoDetails;

  @Expose()
  isHidden?: boolean;

  @Expose()
  isDeleted?: boolean;

  @Expose()
  deletedAt?: Date;

  constructor(
    name: string,
    description: string,
    details: IVideoDetails,
    _id: ID,
  ) {
    this._id = _id;
    this.type = ItemType.VIDEO;
    this.name = name;
    this.description = description;
    this.details = details;
    this.isDeleted = false;
    this.deletedAt = undefined;
  }
}

class BlogItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  isOptional?: boolean = false;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  description: string;

  @Expose()
  type: ItemType = ItemType.BLOG;

  @Expose()
  details?: IBlogDetails;

  @Expose()
  isDeleted?: boolean;

  @Expose()
  deletedAt?: Date;

  @Expose()
  isHidden?: boolean;

  constructor(
    name: string,
    description: string,
    details: IBlogDetails,
    _id: ID,
  ) {
    this._id = _id;
    this.type = ItemType.BLOG;
    this.name = name;
    this.description = description;
    this.details = details;
    this.isDeleted = false;
    this.deletedAt = undefined;
  }
}

/**
 * A peer-reviewed reflection placed in a section like any other item, so it
 * inherits progression, completion and navigation instead of reimplementing
 * them. Holds only the prompt; scores live in the peerReviews module.
 */
class ReflectionItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  description: string;

  @Expose()
  isOptional: boolean;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  type: ItemType = ItemType.REFLECTION;

  @Expose()
  details: IReflectionDetails;

  constructor(
    name: string,
    description: string,
    _id: ID,
    details?: IReflectionDetails,
    isOptional: boolean = false,
  ) {
    this._id = _id;
    this.type = ItemType.REFLECTION;
    this.name = name;
    this.isOptional = isOptional;
    this.description = description;
    this.details = details ?? {};
  }
}

/**
 * A peer-reviewed case study placed in a section like any other item, so it
 * inherits progression, completion and navigation. Holds the case body and the
 * per-item review-rule knobs; responses and comparisons live in the
 * caseStudies module.
 */
class CaseStudyItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  description: string;

  @Expose()
  isOptional: boolean;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  type: ItemType = ItemType.CASE_STUDY;

  @Expose()
  details: ICaseStudyDetails;

  constructor(
    name: string,
    description: string,
    _id: ID,
    details?: ICaseStudyDetails,
    isOptional: boolean = false,
  ) {
    this._id = _id;
    this.type = ItemType.CASE_STUDY;
    this.name = name;
    this.isOptional = isOptional;
    this.description = description;
    this.details = details ?? {};
  }
}

class FeedBackFormItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  description: string;

  @Expose()
  isOptional: boolean;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  type: ItemType = ItemType.FEEDBACK;

  @Expose()
  details: IFeedBackFormDetails;

  constructor(
    name: string,
    description: string,
    _id: ID,
    details?: IFeedBackFormDetails,
    isOptional: boolean = false,
  ) {
    this._id = _id;
    this.type = ItemType.FEEDBACK;
    this.name = name;
    this.isOptional = isOptional;
    this.description = description;

    if (details) {
      this.details = details;
    }
  }
}

class FeedbackSubmissionItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  userId: ID;

  @Expose()
  courseId: ID;

  @Expose()
  courseVersionId: ID;

  /** The lesson the form is about; null for a form that is first in its section. */
  @Expose()
  previousItemId: ID | null;

  @Expose()
  previousItemType: ItemType | null;

  @Expose()
  feedbackFormId: ID;

  @Expose()
  details: Record<string, any>;

  // @Expose()
  // isSkipped: boolean;

  @Expose()
  createdAt: Date;

  @Expose()
  updatedAt: Date;

  @Expose()
  cohortId?: ID;

  /**
   * False once the student sent a newer answer to the same form. Missing on
   * submissions from before this flag existed: readers treat the latest
   * submission per student and form as the current one.
   */
  @Expose()
  isCurrent?: boolean;

  /** The mode the student answered in. Missing on older submissions, which were all strict. */
  @Expose()
  mode?: 'strict' | 'study';

  @Expose()
  replacedAt?: Date;

  constructor(
    userId: string,
    courseId: string,
    courseVersionId: string,
    previousItemId: string,
    previousItemType: ItemType,
    feedbackFormId: string,
    details: Record<string, any>,
    _id?: ID,
    cohortId?: ID,
  ) {
    this._id = _id;
    this.userId = userId;
    this.courseId = courseId;
    this.courseVersionId = courseVersionId;
    this.previousItemId = previousItemId;
    this.previousItemType = previousItemType;
    this.feedbackFormId = feedbackFormId;
    this.details = details;
    // this.isSkipped = isSkipped;
    this.createdAt = new Date();
    this.updatedAt = new Date();
    if(cohortId){
      this.cohortId = cohortId
    }
  }
}

class ProjectItem {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  name: string;

  @Expose()
  isOptional?: boolean = false;

  // See QuizItem.proctoringDetectors for why this has no default value.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  @Expose()
  description: string;

  @Expose()
  type: ItemType = ItemType.PROJECT;

  details?: any;

  @Expose()
  isDeleted?: boolean;

  @Expose()
  deletedAt?: Date;

  @Expose()
  isHidden?: boolean;

  constructor(
    name: string,
    description: string,
    _id: ID,
    details?: any,
    isOptional: boolean = false,
  ) {
    this._id = _id;
    this.type = ItemType.PROJECT;
    this.name = name;
    this.description = description;
    this.isOptional = isOptional;

    if (details) {
      this.details = details;
    }
    this.isDeleted = false;
    this.deletedAt = undefined;
  }
}

class ItemBase {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  itemId?: ID;

  @Expose()
  type: ItemType;

  @Expose()
  order: string;

  @Expose()
  itemDetails: Item;

  constructor(itemBody: any, existingItems: ItemRef[]) {
    this.itemId = new ObjectId();
    const quizDetails = itemBody.quizDetails as IQuizDetails;
    if (itemBody) {
      this.type = itemBody.type;
      switch (this.type) {
        case ItemType.VIDEO:
          this.itemDetails = new VideoItem(
            itemBody.name,
            itemBody.description,
            itemBody.videoDetails,
            this.itemId,
          );
          break;
        case ItemType.QUIZ:
          quizDetails.questionBankRefs = [];
          this.itemDetails = new QuizItem(
            itemBody.name,
            itemBody.description,
            quizDetails,
            this.itemId,
          );
          break;
        case ItemType.BLOG:
          this.itemDetails = new BlogItem(
            itemBody.name,
            itemBody.description,
            itemBody.blogDetails,
            this.itemId,
          );
          break;
        case ItemType.PROJECT:
          // For PROJECT, prefer details.name/description if present (for consistency with validation)
          let pname = itemBody.name;
          let pdesc = itemBody.description;
          if (
            itemBody.details &&
            (itemBody.details.name || itemBody.details.description)
          ) {
            pname = itemBody.details.name || pname;
            pdesc = itemBody.details.description || pdesc;
          }
          this.itemDetails = new ProjectItem(
            pname,
            pdesc,
            this.itemId,
            itemBody.details,
          );
          break;
        case ItemType.FEEDBACK:
          this.itemDetails = new FeedBackFormItem(
            itemBody.name,
            itemBody.description,
            this.itemId,
            itemBody.feedbackFormDetails,
          );
          break;
        case ItemType.REFLECTION:
          this.itemDetails = new ReflectionItem(
            itemBody.name,
            itemBody.description,
            this.itemId,
            itemBody.reflectionDetails,
          );
          break;
        case ItemType.CASE_STUDY:
          this.itemDetails = new CaseStudyItem(
            itemBody.name,
            itemBody.description,
            this.itemId,
            itemBody.caseStudyDetails,
          );
          break;
        default:
          break;
      }
    }

    if (existingItems) {
      const sortedItems = existingItems.sort((a, b) =>
        a.order.localeCompare(b.order),
      );
      this.order = calculateNewOrder(
        sortedItems,
        '_id',
        itemBody.afterItemId,
        itemBody.beforeItemId,
      );
    }
  }
}

class ItemRef {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  type: ItemType;

  @Expose()
  order: string;

  @Expose()
  isHidden?: boolean;

  // The item's own study-mode setting. Lives on the ref (like isHidden) so
  // section item lists carry it. Absent/null means "inherit" — see
  // resolveStudyMode in shared/interfaces/models.ts.
  @Expose()
  studyModeEnabled?: boolean | null;

  // The item's own strict-mode setting, on the ref for the same reason. Absent/null
  // means "inherit" — see resolveStrictMode in shared/interfaces/models.ts.
  @Expose()
  strictModeEnabled?: boolean | null;

  // The item's own lock setting, on the ref for the same reason. Absent/null
  // means "inherit" — see resolveContentLock in shared/interfaces/models.ts.
  @Expose()
  isLocked?: boolean | null;

  @Expose()
  name: string;

  constructor(item: ItemBase) {
    this._id = new ObjectId(item.itemId);
    this.type = item.type;
    this.order = item.order;
    this.name = item.itemDetails.name;
  }
}

class ItemsGroup {
  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  _id?: ID;

  @Expose()
  @Type(() => ItemRef)
  items: ItemRef[];

  @Expose()
  @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
  @Transform(StringToObjectId.transformer, { toClassOnly: true })
  sectionId: ID;

  @Expose()
  isHidden?: boolean;

  constructor(sectionId?: ID, items?: ItemRef[]) {
    this.items = items ? items : [];
    this.sectionId = sectionId;
  }
}

// class AuditTrail {
//   @Expose()
//   @Transform(ObjectIdToString.transformer, { toPlainOnly: true })
//   @Transform(StringToObjectId.transformer, { toClassOnly: true })
//   _id?: ID;

//   @Expose()
//   itemId: ID;

//   @Expose()
//   action: string;

//   constructor(itemId: ID, action: string) {
//     this.itemId = itemId;
//     this.action = action;
//   }
// }

export {
  ItemBase,
  ItemsGroup,
  ItemRef,
  QuizItem,
  VideoItem,
  BlogItem,
  ProjectItem,
  FeedBackFormItem,
  FeedbackSubmissionItem,
  ReflectionItem,
  CaseStudyItem,
};

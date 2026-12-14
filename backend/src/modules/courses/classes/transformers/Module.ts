import {calculateNewOrder} from '#courses/utils/calculateNewOrder.js';

import {Expose, Transform, Type} from 'class-transformer';
import {ObjectId} from 'mongodb';

import {CreateModuleBody} from '../validators/ModuleValidators.js';
import {Section} from './Section.js';
import {
  ObjectIdToString,
  StringToObjectId,
} from '#root/shared/constants/transformerConstants.js';
import {IModule, ID, IDetectorSettings} from '#root/shared/interfaces/models.js';

/**
 * Module data transformation.
 *
 * @category Courses/Transformers
 */
class Module implements IModule {
  @Expose()
  @Transform(ObjectIdToString.transformer, {toPlainOnly: true})
  @Transform(StringToObjectId.transformer, {toClassOnly: true})
  moduleId?: ID;

  @Expose()
  name: string;

  @Expose()
  description: string;

  @Expose()
  order: string;

  @Expose()
  isHidden: boolean = false;

  // Absent/null means "inherit the course's universal proctoring detector
  // list" — see resolveProctoringDetectors in shared/interfaces/models.ts.
  // No default value, unlike isHidden: defaulting this would make every
  // existing module explicitly override proctoring instead of inheriting.
  @Expose()
  proctoringDetectors?: IDetectorSettings[] | null;

  // Absent/null means "inherit" (study mode allowed) — see resolveStudyMode.
  // No default, for the same reason as proctoringDetectors.
  @Expose()
  studyModeEnabled?: boolean | null;

  // Absent/null means "inherit" (included in strict mode) — see resolveStrictMode.
  @Expose()
  strictModeEnabled?: boolean | null;

  // Absent/null means "inherit" (open) — see resolveContentLock.
  @Expose()
  isLocked?: boolean | null;

  @Expose()
  @Type(() => Section)
  sections: Section[];

  @Expose()
  @Type(() => Date)
  createdAt: Date;

  @Expose()
  @Type(() => Date)
  updatedAt: Date;

  @Expose()
  isDeleted?: boolean;

  @Expose()
  @Type(() => Date)
  deletedAt?: Date;

  constructor(moduleBody: CreateModuleBody, existingModules: IModule[]) {
    if (moduleBody) {
      this.name = moduleBody.name;
      this.description = moduleBody.description;
    }
    const sortedModules = existingModules.sort((a, b) =>
      a.order.localeCompare(b.order),
    );
    this.moduleId = new ObjectId();
    this.order = calculateNewOrder(
      sortedModules,
      'moduleId',
      moduleBody.afterModuleId,
      moduleBody.beforeModuleId,
    );
    this.sections = [];
    this.createdAt = new Date();
    this.updatedAt = new Date();
    this.isDeleted = false;
    this.deletedAt = undefined;
    this.isHidden = false;
  }
}

export {Module};

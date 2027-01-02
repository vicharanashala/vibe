import 'reflect-metadata';
import { inject, injectable } from 'inversify';
import {
  CreateModuleBody,
  UpdateModuleBody,
  MoveModuleBody,
} from '../classes/validators/ModuleValidators.js';
import { Module } from '../classes/transformers/Module.js';
import {
  NotFoundError,
  InternalServerError,
  BadRequestError,
  ForbiddenError,
} from 'routing-controllers';
import { calculateNewOrder } from '../utils/calculateNewOrder.js';
import { ICourseVersion, IDetectorSettings } from '#root/shared/interfaces/models.js';
import { BaseService } from '#root/shared/classes/BaseService.js';
import { GLOBAL_TYPES } from '../../../types.js';
import { MongoDatabase } from '#root/shared/database/providers/mongo/MongoDatabase.js';
import { COURSES_TYPES } from '../types.js';
import {
  ICourseRepository,
  IItemRepository,
} from '#root/shared/database/interfaces/index.js';
import {EnrollmentRepository} from '#root/shared/index.js';
import {ClientSession, ObjectId} from 'mongodb';
import {SETTING_TYPES} from '#root/modules/setting/types.js';
import {CourseSettingService} from '#root/modules/setting/index.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {ProgressService} from '#root/modules/users/services/ProgressService.js';
import {
  applySetting,
  assertEveryNodeHasAMode,
  Availability,
  availabilitySettings,
} from '#courses/utils/modeAvailability.js';

@injectable()
export class ModuleService extends BaseService {
  constructor(
    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,

    @inject(GLOBAL_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo: EnrollmentRepository,

    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,

    @inject(SETTING_TYPES.CourseSettingService)
    private readonly courseSettingService: CourseSettingService,

    @inject(USERS_TYPES.ProgressService)
    private readonly progressService: ProgressService,

    @inject(GLOBAL_TYPES.Database)
    private readonly database: MongoDatabase,
  ) {
    super(database);
  }

  public async createModule(
    versionId: string,
    body: CreateModuleBody,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
            
      if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is archived and modules cannot be created");
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);

      // Prevent creation if there is empty section at last
      const modules = version.modules.filter(m => !m.isDeleted);

      if (modules.length > 0) {
        const lastModule = modules[modules.length - 1];

        const sections = lastModule.sections.filter(s => !s.isDeleted);

        // No sections at all
        if (sections.length === 0) {
          throw new BadRequestError(
            'Cannot create a new module. The previous module has no sections.',
          );
        }

        const lastSection = sections[sections.length - 1];

        // Section exists but no items group linked
        if (!lastSection.itemsGroupId) {
          throw new BadRequestError(
            'Cannot create a new module. The last section of the previous module is incomplete.',
          );
        }

        // Fetch items group
        const itemsGroup = await this.itemRepo.readItemsGroup(
          lastSection.itemsGroupId.toString(),
          session,
        );

        // Items group missing
        if (!itemsGroup) {
          throw new BadRequestError(
            'Cannot create a new module. The last section has no valid items group.',
          );
        }

        // Items group exists but empty
        if (!itemsGroup.items || itemsGroup.items.length === 0) {
          throw new BadRequestError(
            'Cannot create a new module. The last section contains no items.',
          );
        }
      }

      const module = new Module(body, version.modules);
      version.modules.push(module);
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      return updatedVersion;
    });
  }

  public async updateModule(
    versionId: string,
    moduleId: string,
    body: UpdateModuleBody,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be updated.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      if (body.name) module.name = body.name;
      if (body.description) module.description = body.description;
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      return updatedVersion;
    });
  }

  /**
   * Sets or clears this module's proctoring detector override. `null` clears
   * it back to "inherit the course's universal setting" -- deleting the key
   * (not setting it to undefined) so updateVersion's whole-array $set
   * correctly omits it from the stored subdocument, rather than silently
   * leaving whatever was there before untouched.
   *
   * Deliberately does not cascade the value onto the module's items (unlike
   * toggleModuleVisibility's isHidden cascade) — an item can still
   * independently override this module's setting, and readItem's
   * resolveProctoringDetectors call resolves the effective value at read
   * time, so nothing needs to be physically propagated onto each item.
   */
  public async updateModuleProctoringStatus(
    versionId: string,
    moduleId: string,
    detectors: IDetectorSettings[] | null,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);

      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be updated.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      if (detectors === null) {
        delete module.proctoringDetectors;
      } else {
        module.proctoringDetectors = detectors;
      }
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      return updatedVersion;
    });
  }

  /**
   * Sets or clears this module's study-mode setting. `null` clears it back to
   * "inherit" by deleting the key, for the same reason as
   * updateModuleProctoringStatus. Not cascaded onto sections or items:
   * resolveStudyMode resolves the effective value at read time.
   */
  public async updateModuleStudyMode(
    versionId: string,
    moduleId: string,
    studyModeEnabled: boolean | null,
  ) {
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
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      if (studyModeEnabled === null) {
        delete module.studyModeEnabled;
      } else {
        module.studyModeEnabled = studyModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      return this.courseRepo.updateVersion(versionId, version, session);
    });
  }

  /**
   * Sets or clears this module's strict-mode setting. `null` clears it back to
   * "inherit" (included in strict mode by default). Updates version item counts
   * and enrolled students' strict progress.
   */
  public async updateModuleStrictMode(
    versionId: string,
    moduleId: string,
    strictModeEnabled: boolean | null,
  ) {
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
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      if (strictModeEnabled === null) {
        delete module.strictModeEnabled;
      } else {
        module.strictModeEnabled = strictModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      await this.courseRepo.updateVersion(versionId, version, session);

      const {totalItems, itemCounts} =
        await this.itemRepo.calculateItemCountsForVersion(versionId, session);
      version.totalItems = totalItems;
      version.itemCounts = itemCounts;

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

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

      return updatedVersion;
    });
  }

  /**
   * Sets both of this module's mode settings from one "Available in" value
   * (design D2) in one transaction, after the at-least-one-mode check.
   * Recomputes strict counts and progress when the strict setting changes.
   * Returns the version and the settings before the change (for the audit).
   */
  public async updateModuleAvailability(
    versionId: string,
    moduleId: string,
    mode: Availability,
  ) {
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
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      const before = {
        studyModeEnabled: module.studyModeEnabled ?? null,
        strictModeEnabled: module.strictModeEnabled ?? null,
      };
      const after = availabilitySettings(mode);
      applySetting(module as any, 'studyModeEnabled', after.studyModeEnabled);
      applySetting(module as any, 'strictModeEnabled', after.strictModeEnabled);
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      let updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );
      if (before.strictModeEnabled !== after.strictModeEnabled) {
        updatedVersion = await this._recomputeStrict(version, session);
      }
      return {version: updatedVersion, before, after};
    });
  }

  /** Strict item counts and every enrolled student's strict progress, after a strict-mode change. */
  private async _recomputeStrict(
    version: ICourseVersion,
    session: ClientSession,
  ) {
    const versionId = version._id.toString();
    const {totalItems, itemCounts} =
      await this.itemRepo.calculateItemCountsForVersion(versionId, session);
    version.totalItems = totalItems;
    version.itemCounts = itemCounts;
    const updatedVersion = await this.courseRepo.updateVersion(
      versionId,
      version,
      session,
    );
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
    return updatedVersion;
  }

  /**
   * Sets or clears this module's lock setting. `null` clears it back to
   * "inherit" by deleting the key. Not cascaded: resolveContentLock resolves
   * the effective value at read time, so a lesson's own setting survives.
   */
  public async updateModuleLock(
    versionId: string,
    moduleId: string,
    isLocked: boolean | null,
  ) {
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
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      if (isLocked === null) {
        delete module.isLocked;
      } else {
        module.isLocked = isLocked;
      }
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      return this.courseRepo.updateVersion(versionId, version, session);
    });
  }

  public async moveModule(
    versionId: string,
    moduleId: string,
    body: MoveModuleBody,
  ) {
    return this._withTransaction(async session => {
      const [versionStatus,isLinearProgressionEnabled]=await Promise.all(
        [this.courseRepo.getCourseVersionStatus(versionId,session),
        this.courseSettingService.isLinearProgressionEnabledByVersionId(versionId,session)]
      );

      if(versionStatus==="archived"){
        throw new ForbiddenError("This course version is archived and cannot be modified.");
      }

      if(isLinearProgressionEnabled){
        throw new ForbiddenError("Cannot re-order modules, because Linear progression is enabled")
      }
      const { afterModuleId, beforeModuleId } = body;
      if (!afterModuleId && !beforeModuleId) {
        throw new BadRequestError(
          'Either afterModuleId or beforeModuleId is required',
        );
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      const sorted = version.modules
        .slice()
        .sort((a, b) => a.order.localeCompare(b.order));
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      module.order = calculateNewOrder(
        sorted,
        'moduleId',
        afterModuleId,
        beforeModuleId,
      );
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );
      return updatedVersion;
    });
  }

  public async deleteModule(versionId: string, moduleId: string) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and modules cannot be deleted.");
        }
      const deleted = await this.courseRepo.deleteModule(
        versionId,
        moduleId,
        session,
      );
      if (!deleted)
        throw new InternalServerError(`Failed to delete module ${moduleId}`);

      // update total item count
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      // version.totalItems = await this.itemRepo.CalculateTotalItemsCount(
      //   version.courseId.toString(),
      //   version._id.toString(),
      //   session,
      // );

      const { totalItems, itemCounts } =
        await this.itemRepo.calculateItemCountsForVersion(
          version._id.toString(),
          session
        );

      version.totalItems = totalItems;
      version.itemCounts = itemCounts;
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      if (!updatedVersion) {
        throw new InternalServerError(
          `Failed to update version ${versionId} after module deletion`,
        );
      }
    });
  }

  public async readModule(versionId: string, moduleId: string) {
    return this._withTransaction(async session => {
      const version = await this.courseRepo.readVersion(versionId, session);
      const module = version.modules.find(
        m => m.moduleId.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);
      return module;
    });
  }

  public async toggleModuleVisibility(
    versionId: string,
    moduleId: string,
    isHidden: boolean,
  ) {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);
      const module = version.modules.find(
        m => m.moduleId.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);

      let itemGroupIds = [];

      module.sections.forEach(section => {
        section.isHidden = isHidden;
        section.updatedAt = new Date();
        itemGroupIds.push(section.itemsGroupId && section.itemsGroupId);
      });

      itemGroupIds = itemGroupIds.filter(id => id);

      const itemGroups = await this.itemRepo.getItemGroupsByIds(
        itemGroupIds,
        session,
      );

      itemGroups.map(async group => {
        group._id = new ObjectId(group._id);
        group.isHidden = isHidden;
        group.items = group.items.map(item => {
          item._id = typeof item._id === "string" ? new ObjectId(item._id) : item._id;
          item.isHidden = isHidden;
          return item;
        });
        group.sectionId = typeof group.sectionId === "string" ? new ObjectId(group.sectionId) : group.sectionId;
      });

      module.isHidden = isHidden;
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      if (itemGroups.length > 0) {
        await this.itemRepo.updateItemsGroupsBulk(itemGroups, session);
      }
      const itemIds = itemGroups.reduce((acc, group) => {
        const ids = group.items.map(item => item._id);
        return acc.concat(ids);
      }, []);

      if (itemIds.length > 0) {
        await this.enrollmentRepo.setWatchTimeVisibility(
          itemIds,
          isHidden,
          session,
        );
      }

       const { totalItems, itemCounts } =
        await this.itemRepo.calculateItemCountsForVersion(
          version._id.toString(),
          session
        );

        version.totalItems = totalItems;
        version.itemCounts = itemCounts;

      const updatedVersionWithCounts = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      return updatedVersionWithCounts;
    });
  }
}

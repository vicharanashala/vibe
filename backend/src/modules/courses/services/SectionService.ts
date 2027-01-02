import {calculateNewOrder} from '#courses/utils/calculateNewOrder.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {injectable, inject} from 'inversify';
import {ClientSession, ObjectId, UpdateResult} from 'mongodb';
import {
  NotFoundError,
  InternalServerError,
  BadRequestError,
  ForbiddenError,
} from 'routing-controllers';
import {COURSES_TYPES} from '#courses/types.js';
import {ItemsGroup} from '#courses/classes/transformers/Item.js';
import {Section} from '#courses/classes/transformers/Section.js';
import {CreateSectionBody} from '#courses/classes/validators/SectionValidators.js';
import {BaseService} from '#root/shared/classes/BaseService.js';
import {ICourseRepository} from '#root/shared/database/interfaces/ICourseRepository.js';
import {IItemRepository} from '#root/shared/database/interfaces/IItemRepository.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {ICourseVersion} from '#root/shared/interfaces/models.js';
import {EnrollmentRepository, ProgressRepository} from '#root/shared/index.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {ProgressService} from '#root/modules/users/services/ProgressService.js';
import { SETTING_TYPES } from '#root/modules/setting/types.js';
import { CourseSettingService } from '#root/modules/setting/index.js';
import {
  applySetting,
  assertEveryNodeHasAMode,
  Availability,
  availabilitySettings,
} from '#courses/utils/modeAvailability.js';
@injectable()
export class SectionService extends BaseService {
  constructor(
    @inject(COURSES_TYPES.ItemRepo)
    private readonly itemRepo: IItemRepository,
    @inject(GLOBAL_TYPES.CourseRepo)
    private readonly courseRepo: ICourseRepository,
    @inject(GLOBAL_TYPES.EnrollmentRepo)
    private readonly enrollmentRepo: EnrollmentRepository,
    @inject(USERS_TYPES.ProgressRepo)
    private readonly progressRepo: ProgressRepository,
    @inject(USERS_TYPES.ProgressService)
    private readonly progressService: ProgressService,
    @inject(SETTING_TYPES.CourseSettingService)
    private readonly courseSettingService: CourseSettingService,
    @inject(GLOBAL_TYPES.Database)
    private readonly database: MongoDatabase,
  ) {
    super(database);
  }

  async createSection(
    versionId: string,
    moduleId: string,
    body: CreateSectionBody,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot create sections.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);

      //Find Module
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) {
        throw new NotFoundError('Module not found');
      }

      // Prevent creation if the previous section is empty
      const sections = module.sections.filter(s => !s.isDeleted);
      if (sections.length > 0) {
        const lastSection = sections[sections.length - 1];
        //fetch items group
        const itemsGroup = await this.itemRepo.readItemsGroup(
          lastSection.itemsGroupId.toString(),
          session,
        );
        // if no items in the items group, prevent creation
        if (itemsGroup.items.length === 0) {
          throw new BadRequestError(
            'cannot create a new section. The previous section has no items.',
          );
        }
      }

      //Create Section
      const section = new Section(body, module.sections);

      //Create ItemsGroup
      let itemsGroup = new ItemsGroup(section.sectionId);
      itemsGroup = await this.itemRepo.createItemsGroup(itemsGroup, session);

      //Assign ItemsGroup to Section
      section.itemsGroupId = new ObjectId(itemsGroup._id);

      //Add Section to Module
      module.sections.push(section);

      //Update Module Update Date
      module.updatedAt = new Date();

      //Update Version Update Date
      version.updatedAt = new Date();

      //Update Version
      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );
      if (!updatedVersion) {
        throw new InternalServerError('Failed to update course version');
      }

      return updatedVersion;
    });
  }

  async updateSection(
    versionId: string,
    moduleId: string,
    sectionId: string,
    body: CreateSectionBody,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);

      //Find Module
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new InternalServerError('Module not found');

      //Find Section
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );
      if (!section) throw new InternalServerError('Section not found');

      //Update Section
      Object.assign(section, body.name ? {name: body.name} : {});
      Object.assign(
        section,
        body.description ? {description: body.description} : {},
      );
      section.updatedAt = new Date();

      //Update Module Update Date
      module.updatedAt = new Date();

      //Update Version Update Date
      version.updatedAt = new Date();

      //Update Version
      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );
      if (!updatedVersion) {
        throw new InternalServerError('Failed to update Section');
      }
      return updatedVersion;
    });
  }

  async moveSection(
    versionId: string,
    moduleId: string,
    sectionId: string,
    afterSectionId: string,
    beforeSectionId: string,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const [versionStatus,isLinearProgressionEnabled]=await Promise.all(
        [this.courseRepo.getCourseVersionStatus(versionId,session),
        this.courseSettingService.isLinearProgressionEnabledByVersionId(versionId,session)]
      );
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      
      if(isLinearProgressionEnabled){
        throw new ForbiddenError("Cannot re-order sections, because Linear progression is enabled")
      }
      const version = await this.courseRepo.readVersion(versionId, session);

      //Find Module
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );

      //Find Section
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );

      //Sort Sections based on order
      const sortedSections = module.sections.sort((a, b) =>
        a.order.localeCompare(b.order),
      );

      //Calculate New Order
      const newOrder = calculateNewOrder(
        sortedSections,
        'sectionId',
        afterSectionId,
        beforeSectionId,
      );

      //Update Section Order
      section.order = newOrder;
      section.updatedAt = new Date();

      //Sort Sections based on order
      module.sections.sort((a, b) => a.order.localeCompare(b.order));

      //Update Module Update Date
      module.updatedAt = new Date();

      //Update Version Update Date
      version.updatedAt = new Date();

      //Update Version
      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );

      if (!updatedVersion) {
        throw new InternalServerError('Failed to move Section');
      }

      return updatedVersion;
    });
  }

  async deleteSection(
    versionId: string,
    moduleId: string,
    sectionId: string,
  ): Promise<UpdateResult | null> {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and sections cannot be deleted");
        }
      const readCourseVersion = await this.courseRepo.readVersion(
        versionId,
        session,
      );

      if (!readCourseVersion) {
        throw new NotFoundError('Course Version not found');
      }

      const modules = readCourseVersion.modules;
      if (!modules) {
        throw new NotFoundError('../../../modules not found');
      }

    
      const activeModules = modules.filter((m: any) => !m.isDeleted);
      const moduleIndex = activeModules.findIndex((m: any) =>
        (m.sections || []).some((s: any) => s.sectionId?.toString() === sectionId)
      );

      if (moduleIndex !== -1) {
        const isLastModule = moduleIndex === activeModules.length - 1;

        if (!isLastModule) {
          const sections = (activeModules[moduleIndex].sections || []).filter((s: any) => !s.isDeleted);
          const isOnlySection = sections.length === 1;
          const isLastSection = sections[sections.length - 1]?.sectionId?.toString() === sectionId;

          if (isOnlySection) {
            throw new BadRequestError(
              'Cannot delete this section. It is the only section in its module, and a subsequent module exists.',
            );
          }

          if (isLastSection) {
            const newLastSection = sections[sections.length - 2];
            const newLastItemsGroup = newLastSection?.itemsGroupId
              ? await this.itemRepo.readItemsGroup(newLastSection.itemsGroupId.toString(), session)
              : null;
            if (!newLastItemsGroup?.items?.length) {
              throw new BadRequestError(
                'Cannot delete this section. The section that would become the last in this module has no items.',
              );
            }
          }
        }
      }

      const deleteResult = await this.courseRepo.deleteSection(
        versionId,
        moduleId,
        sectionId,
        readCourseVersion,
        session,
      );

      if (!deleteResult) {
        throw new NotFoundError('Section not found');
      }

      const updatedVersion = await this.courseRepo.readVersion(
        versionId,
        session,
      );

      if (!updatedVersion) {
        throw new NotFoundError('Updated version not found');
      }

      const {totalItems, itemCounts} =
        await this.itemRepo.calculateItemCountsForVersion(
          updatedVersion._id.toString(),
          session,
        );

      updatedVersion.totalItems = totalItems;
      updatedVersion.itemCounts = itemCounts;
      updatedVersion.updatedAt = new Date();

      await this.courseRepo.updateVersion(
        updatedVersion._id.toString(),
        updatedVersion,
        session,
      );

      return deleteResult;
    });
  }

  /**
   * Sets or clears this section's study-mode setting (`null` = inherit from
   * the module). Not cascaded onto items: resolveStudyMode resolves the
   * effective value at read time.
   */
  async updateSectionStudyMode(
    versionId: string,
    moduleId: string,
    sectionId: string,
    studyModeEnabled: boolean | null,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be modified.',
        );
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );
      if (!section) throw new NotFoundError(`Section ${sectionId} not found.`);

      if (studyModeEnabled === null) {
        delete section.studyModeEnabled;
      } else {
        section.studyModeEnabled = studyModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      section.updatedAt = new Date();
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      return this.courseRepo.updateVersion(versionId, version, session);
    });
  }

  /**
   * Sets or clears this section's strict-mode setting (`null` = inherit from
   * the module). Updates version item counts and enrolled students' strict progress.
   */
  async updateSectionStrictMode(
    versionId: string,
    moduleId: string,
    sectionId: string,
    strictModeEnabled: boolean | null,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be modified.',
        );
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );
      if (!section) throw new NotFoundError(`Section ${sectionId} not found.`);

      if (strictModeEnabled === null) {
        delete section.strictModeEnabled;
      } else {
        section.strictModeEnabled = strictModeEnabled;
      }
      // Safety net for the old per-mode endpoints and direct API calls.
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      section.updatedAt = new Date();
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
   * Sets both of this section's mode settings from one "Available in" value
   * (design D2) in one transaction, after the at-least-one-mode check.
   * Recomputes strict counts and progress when the strict setting changes.
   */
  async updateSectionAvailability(
    versionId: string,
    moduleId: string,
    sectionId: string,
    mode: Availability,
  ) {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be modified.',
        );
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );
      if (!section) throw new NotFoundError(`Section ${sectionId} not found.`);

      const before = {
        studyModeEnabled: section.studyModeEnabled ?? null,
        strictModeEnabled: section.strictModeEnabled ?? null,
      };
      const after = availabilitySettings(mode);
      applySetting(section as any, 'studyModeEnabled', after.studyModeEnabled);
      applySetting(
        section as any,
        'strictModeEnabled',
        after.strictModeEnabled,
      );
      await assertEveryNodeHasAMode(this.itemRepo, version, session);
      section.updatedAt = new Date();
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
   * Sets or clears this section's lock setting. `null` clears it back to
   * "inherit from the module". Not cascaded onto items: resolveContentLock
   * resolves the effective value at read time.
   */
  async updateSectionLock(
    versionId: string,
    moduleId: string,
    sectionId: string,
    isLocked: boolean | null,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus = await this.courseRepo.getCourseVersionStatus(
        versionId,
        session,
      );
      if (versionStatus === 'archived') {
        throw new ForbiddenError(
          'This course version is archived and cannot be modified.',
        );
      }
      const version = await this.courseRepo.readVersion(versionId, session);
      if (!version) throw new NotFoundError(`Version ${versionId} not found.`);
      const module = version.modules.find(
        m => m.moduleId?.toString() === moduleId,
      );
      if (!module) throw new NotFoundError(`Module ${moduleId} not found.`);
      const section = module.sections.find(
        s => s.sectionId?.toString() === sectionId,
      );
      if (!section) throw new NotFoundError(`Section ${sectionId} not found.`);

      if (isLocked === null) {
        delete section.isLocked;
      } else {
        section.isLocked = isLocked;
      }
      section.updatedAt = new Date();
      module.updatedAt = new Date();
      version.updatedAt = new Date();

      return this.courseRepo.updateVersion(versionId, version, session);
    });
  }

  async toggleSectionVisibility(
    versionId: string,
    moduleId: string,
    sectionId: string,
    hide: boolean,
  ): Promise<ICourseVersion> {
    return this._withTransaction(async session => {
      const versionStatus=await this.courseRepo.getCourseVersionStatus(versionId,session);
      
      if(versionStatus==="archived"){
          throw new ForbiddenError("This course version is archived and cannot be modified.");
        }
      const version = await this.courseRepo.readVersion(versionId, session);

      // Find Module
      const module = version.modules.find(
        m => m.moduleId.toString() === moduleId,
      );
      if (!module) throw new InternalServerError('Module not found');

      // Find Section
      const section = module.sections.find(
        s => s.sectionId.toString() === sectionId,
      );
      if (!section) throw new InternalServerError('Section not found');

      section.isHidden = hide;
      section.updatedAt = new Date();

      // Update Module Update Date
      module.updatedAt = new Date();

      // Hide all items in the section
      const itemsGroupId = section.itemsGroupId.toString();
      const itemsGroup = await this.itemRepo.readItemsGroup(
        itemsGroupId,
        session,
      );
      if (itemsGroup) {
        itemsGroup.isHidden = hide;
        itemsGroup.items.forEach(item => {
          item.isHidden = hide;
        });
        await this.itemRepo.updateItemsGroup(itemsGroupId, itemsGroup, session);
      }

      await this.enrollmentRepo.setWatchTimeVisibility(
        itemsGroup.items.map(item => item._id.toString()),
        hide,
        session,
      );

      if (hide == true) {
        // Update currentSection for progress to next non-hidden section.
        const sections = module.sections;
        const currentIndex = sections.findIndex(s => s.sectionId === sectionId);
        let nextSection = null;
        for (let i = currentIndex + 1; i < sections.length; i++) {
          if (!sections[i].isHidden) {
            nextSection = sections[i];
            break;
          }
        }

        // fallback backward
        if (!nextSection) {
          for (let i = currentIndex - 1; i >= 0; i--) {
            if (!sections[i].isHidden) {
              nextSection = sections[i];
              break;
            }
          }
        }

        if (nextSection) {
          // first item of the next section
          const nextItemsGroup = await this.itemRepo.readItemsGroup(
            nextSection.itemsGroupId.toString(),
            session,
          );
          if (nextItemsGroup && nextItemsGroup.items.length > 0) {
            const nextItemId = nextItemsGroup.items[0]._id.toString();
            await this.progressRepo.updateProgressBySectionId(
              section.sectionId.toString(),
              {currentSection: nextSection.sectionId, currentItem: nextItemId},
              session,
            );
          }
        }
      }

      // Update Version Update Date
      const {totalItems, itemCounts} =
        await this.itemRepo.calculateItemCountsForVersion(
          version._id.toString(),
          session,
        );

      version.totalItems = totalItems;
      version.itemCounts = {...itemCounts};

      version.updatedAt = new Date();
      // Update Version
      const updatedVersion = await this.courseRepo.updateVersion(
        versionId,
        version,
        session,
      );
      if (!updatedVersion) {
        throw new InternalServerError('Failed to update Section');
      }

      return updatedVersion;
    });
  }
}

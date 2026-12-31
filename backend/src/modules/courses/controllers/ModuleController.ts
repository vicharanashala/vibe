import {
  ModuleDataResponse,
  ModuleNotFoundErrorResponse,
  CreateModuleParams,
  CreateModuleBody,
  VersionModuleParams,
  UpdateModuleBody,
  MoveModuleBody,
  ModuleDeletedResponse,
  HideModuleParams,
  HideModuleBody,
  ModuleProctoringBody,
} from '#courses/classes/validators/ModuleValidators.js';
import { ModuleService } from '#courses/services/ModuleService.js';
import { Ability } from '#root/shared/functions/AbilityDecorator.js';
import { COURSES_TYPES } from '#courses/types.js';
import { BadRequestErrorResponse } from '#root/shared/middleware/errorHandler.js';
import { instanceToPlain } from 'class-transformer';
import { injectable, inject } from 'inversify';
import {
  JsonController,
  Post,
  HttpCode,
  Params,
  Body,
  Put,
  Delete,
  ForbiddenError,
  Authorized,
  UseInterceptor,
  Req,
} from 'routing-controllers';
import { OpenAPI, ResponseSchema } from 'routing-controllers-openapi';
import {
  CourseVersionActions,
  getCourseVersionAbility,
} from '../abilities/versionAbilities.js';
import { subject } from '@casl/ability';
import {StudyModeBody} from '../classes/validators/StudyModeValidators.js';
import {StrictModeBody} from '../classes/validators/StrictModeValidators.js';
import {ContentLockBody} from '../classes/validators/ContentLockValidators.js';
import {
  AvailabilityBody,
  ItemAvailabilityResponse,
  NoModeAvailableErrorResponse,
} from '../classes/validators/AvailabilityValidators.js';
import { AuditTrailsHandler } from '#root/shared/middleware/auditTrails.js';
import { setAuditTrail } from '#root/utils/setAuditTrail.js';
import {
  AuditAction,
  AuditCategory,
  OutComeStatus,
} from '#root/modules/auditTrails/interfaces/IAuditTrails.js';
import { ObjectId } from 'mongodb';
import { CourseVersionService } from '../services/CourseVersionService.js';
import { get } from 'http';

@OpenAPI({
  tags: ['Course Modules'],
})
@injectable()
@JsonController('/courses')
export class ModuleController {
  constructor(
    @inject(COURSES_TYPES.ModuleService)
    private service: ModuleService,

    @inject(COURSES_TYPES.CourseVersionService)
    private courseVersionService: CourseVersionService,
  ) { }

  @OpenAPI({
    summary: 'Create a module',
    description: `Creates a new module within a specific course version.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @Post('/versions/:versionId/modules')
  @UseInterceptor(AuditTrailsHandler)
  @HttpCode(201)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module created successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async create(
    @Params() params: CreateModuleParams,
    @Body() body: CreateModuleBody,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId } = params;

    // Build the subject context first
    const courseVersionSubject = subject('CourseVersion', { versionId });

    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to create modules in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );

    const updated = await this.service.createModule(params.versionId, body);

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_ADD,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(updated._id.toString()),
      },
      changes: {
        after: {
          name: body.name,
          description: body.description,
          afterModuleId: body.afterModuleId,
          beforeModuleId: body.beforeModuleId,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return { version: instanceToPlain(updated) };
  }

  @OpenAPI({
    summary: 'Update a module',
    description: `Updates the content or metadata of a module in a given course version.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @Put('/versions/:versionId/modules/:moduleId')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async update(
    @Params() params: VersionModuleParams,
    @Body() body: UpdateModuleBody,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId, moduleId } = params;

    // Build the subject context first
    const courseVersionSubject = subject('CourseVersion', { versionId });

    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }
    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );
    const getNameAndDescription = getCourse.modules.filter(module => {
      return module.moduleId === moduleId;
    });
    const updated = await this.service.updateModule(versionId, moduleId, body);

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {
          name: getNameAndDescription[0].name,
          description: getNameAndDescription[0].description,
        },
        after: {
          name: body.name,
          description: body.description,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return { version: instanceToPlain(updated) };
  }

  @OpenAPI({
    summary: 'Override this module\'s proctoring status',
    description: `Sets or clears this module's proctoring override, taking precedence over the course-wide (universal) proctoring setting for every item in the module that does not have its own item-level override.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/proctoring')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module proctoring status updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async updateProctoringStatus(
    @Params() params: VersionModuleParams,
    @Body() body: ModuleProctoringBody,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId, moduleId } = params;
    const { detectors } = body;

    const courseVersionSubject = subject('CourseVersion', { versionId });
    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );
    const existingModule = getCourse.modules.find(
      module => module.moduleId === moduleId,
    );

    const updated = await this.service.updateModuleProctoringStatus(
      versionId,
      moduleId,
      detectors,
    );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE_PROCTORING,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {
          detectors: existingModule?.proctoringDetectors,
        },
        after: {
          detectors,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return { version: instanceToPlain(updated) };
  }

  @OpenAPI({
    summary: "Set this module's study-mode setting",
    description: `Allows or disallows study mode for every section and item in the module that has no setting of its own, or clears the setting (null) so the module is open to study mode again.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/study-mode')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module study-mode setting updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async updateStudyMode(
    @Params() params: VersionModuleParams,
    @Body() body: StudyModeBody,
    @Ability(getCourseVersionAbility) {ability, user},
    @Req() req: Request,
  ) {
    const {versionId, moduleId} = params;

    const courseVersionSubject = subject('CourseVersion', {versionId});
    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );
    const existingModule = getCourse.modules.find(
      module => module.moduleId === moduleId,
    );

    const updated = await this.service.updateModuleStudyMode(
      versionId,
      moduleId,
      body.studyModeEnabled,
    );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE_STUDY_MODE,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {studyModeEnabled: existingModule?.studyModeEnabled ?? null},
        after: {studyModeEnabled: body.studyModeEnabled},
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return {version: instanceToPlain(updated)};
  }

  @OpenAPI({
    summary: "Set this module's strict-mode setting",
    description: `Includes or removes every section and item in the module from strict mode and strict progress (unless overridden below), or clears the setting (null) so it inherits default strict-mode inclusion.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/strict-mode')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module strict-mode setting updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async updateStrictMode(
    @Params() params: VersionModuleParams,
    @Body() body: StrictModeBody,
    @Ability(getCourseVersionAbility) {ability, user},
    @Req() req: Request,
  ) {
    const {versionId, moduleId} = params;

    const courseVersionSubject = subject('CourseVersion', {versionId});
    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );
    const existingModule = getCourse.modules.find(
      module => module.moduleId === moduleId,
    );

    const updated = await this.service.updateModuleStrictMode(
      versionId,
      moduleId,
      body.strictModeEnabled,
    );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE_STRICT_MODE,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {strictModeEnabled: existingModule?.strictModeEnabled ?? null},
        after: {strictModeEnabled: body.strictModeEnabled},
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return {version: instanceToPlain(updated)};
  }

  @OpenAPI({
    summary: "Set this module's availability (study mode, strict mode or both)",
    description: `Sets the module's study-mode and strict-mode settings at once from one value: inherit (clears both), both, study (study mode only) or strict (strict mode only). Refused with 409 NO_MODE_AVAILABLE if any module, section or item would be left in neither mode.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/availability')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module availability updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  @ResponseSchema(NoModeAvailableErrorResponse, {
    description:
      'NO_MODE_AVAILABLE: the change would leave a module, section or item in neither mode',
    statusCode: 409,
  })
  async updateAvailability(
    @Params() params: VersionModuleParams,
    @Body() body: AvailabilityBody,
    @Ability(getCourseVersionAbility) {ability, user},
    @Req() req: Request,
  ) {
    const {versionId, moduleId} = params;

    const courseVersionSubject = subject('CourseVersion', {versionId});
    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }

    const {version, before, after} =
      await this.service.updateModuleAvailability(
        versionId,
        moduleId,
        body.mode,
      );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE_AVAILABILITY,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(version.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {before, after: {mode: body.mode, ...after}},
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return {version: instanceToPlain(version)};
  }

  @OpenAPI({
    summary: "Set this module's lock setting",
    description: `Locks every section and item in the module that has no setting of its own for students, keeps them open, or clears the setting (null).<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/lock')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module lock setting updated successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async updateLock(
    @Params() params: VersionModuleParams,
    @Body() body: ContentLockBody,
    @Ability(getCourseVersionAbility) {ability, user},
    @Req() req: Request,
  ) {
    const {versionId, moduleId} = params;

    const courseVersionSubject = subject('CourseVersion', {versionId});
    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to update modules in this course version',
      );
    }

    const updated = await this.service.updateModuleLock(
      versionId,
      moduleId,
      body.isLocked,
    );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_UPDATE_LOCK,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        after: {isLocked: body.isLocked},
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });

    return {version: instanceToPlain(updated)};
  }

  @OpenAPI({
    summary: 'Hide or Unhide a module',
    description: `Toggles the visibility of a module within a specific course version.<br/>
Accessible to:
- Instructors, students and all of the course.`,
  })
  @Authorized()
  @HttpCode(200)
  @Put('/versions/:versionId/modules/:moduleId/toggle-visibility')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module visibility toggled successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async toggleVisibility(
    @Params() params: HideModuleParams,
    @Body() body: HideModuleBody,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId, moduleId } = params;

    const { hide } = body;
    // Build the subject context first
    const courseVersionSubject = subject('CourseVersion', { versionId });

    if (!ability.can(CourseVersionActions.View, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to toggle module visibility in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );

    const updated = await this.service.toggleModuleVisibility(
      versionId,
      moduleId,
      hide,
    );

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action:AuditAction.MODULE_HIDE ,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {
          isHidden: !hide,
        },
        after: {
          isHidden: hide,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });
    return { version: instanceToPlain(updated) };
  }

  @OpenAPI({
    summary: 'Reorder a module',
    description: `Changes the position of a module within the sequence of modules in the course version.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @Put('/versions/:versionId/modules/:moduleId/move')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDataResponse, {
    description: 'Module moved successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async move(
    @Params() params: VersionModuleParams,
    @Body() body: MoveModuleBody,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId, moduleId } = params;

    // Build the subject context first
    const courseVersionSubject = subject('CourseVersion', { versionId });

    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to move modules in this course version',
      );
    }
    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );

    const sortedBefore = [...getCourse.modules].sort((a, b) =>
      a.order.localeCompare(b.order),
    );

    const positionBeforeChange = sortedBefore.findIndex(
      module => module.moduleId === moduleId
    );

    const beforeModule = sortedBefore[positionBeforeChange - 1] ?? null;
    const afterModule = sortedBefore[positionBeforeChange + 1] ?? null;

    const orderBefore = positionBeforeChange !== -1
      ? sortedBefore[positionBeforeChange].order
      : null;

    const updated = await this.service.moveModule(versionId, moduleId, body);

    const sortedAfter = [...updated.modules].sort((a, b) =>
      a.order.localeCompare(b.order),
    );

    const positionAfterChange = sortedAfter.findIndex(
      module => module.moduleId?.toString() === moduleId
    );

    const beforeModuleAfter = sortedAfter[positionAfterChange - 1] ?? null;
    const afterModuleAfter = sortedAfter[positionAfterChange + 1] ?? null;

    const orderAfter = positionAfterChange !== -1
      ? sortedAfter[positionAfterChange].order
      : null;

    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_REORDER,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
        relatedIds: {
          afterModuleId: body.afterModuleId === undefined ? null : ObjectId.createFromHexString(body.afterModuleId),
          beforeModuleId: body.beforeModuleId === undefined ? null : ObjectId.createFromHexString(body.beforeModuleId),
        },
      },
      changes: {
        before: {
          beforeModuleId: beforeModule ? ObjectId.createFromHexString(beforeModule.moduleId.toString()) : null,
          afterModuleId: afterModule ? ObjectId.createFromHexString(afterModule.moduleId.toString()) : null,
          order: orderBefore,
        },
        after: {
          beforeModuleId: beforeModuleAfter ? ObjectId.createFromHexString(beforeModuleAfter.moduleId.toString()) : null,
          afterModuleId: afterModuleAfter ? ObjectId.createFromHexString(afterModuleAfter.moduleId.toString()) : null,
          order: orderAfter,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });
    return { version: instanceToPlain(updated) };
  }

  @OpenAPI({
    summary: 'Delete a module',
    description: `Deletes a module from a specific course version.<br/>
Accessible to:
- Instructors or managers of the course.`,
  })
  @Authorized()
  @Delete('/versions/:versionId/modules/:moduleId')
  @UseInterceptor(AuditTrailsHandler)
  @ResponseSchema(ModuleDeletedResponse, {
    description: 'Module deleted successfully',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request Error',
    statusCode: 400,
  })
  @ResponseSchema(ModuleNotFoundErrorResponse, {
    description: 'Module not found',
    statusCode: 404,
  })
  async delete(
    @Params() params: VersionModuleParams,
    @Ability(getCourseVersionAbility) { ability, user },
    @Req() req: Request,
  ) {
    const { versionId, moduleId } = params;

    // Build the subject context first
    const courseVersionSubject = subject('CourseVersion', { versionId });

    if (!ability.can(CourseVersionActions.Modify, courseVersionSubject)) {
      throw new ForbiddenError(
        'You do not have permission to delete modules in this course version',
      );
    }

    const getCourse = await this.courseVersionService.readCourseVersion(
      versionId,
      user._id,
    );

    await this.service.deleteModule(versionId, moduleId);
    setAuditTrail(req, {
      category: AuditCategory.MODULE,
      action: AuditAction.MODULE_DELETE,
      actor: {
        id: ObjectId.createFromHexString(user._id.toString()),
        name: `${user.firstName} ${user.lastName}`,
        email: user.email,
        role: user.roles,
      },
      context: {
        courseId: ObjectId.createFromHexString(getCourse.courseId.toString()),
        courseVersionId: ObjectId.createFromHexString(versionId),
        moduleId: ObjectId.createFromHexString(moduleId),
      },
      changes: {
        before: {
          order: getCourse.modules.find(m => m.moduleId === moduleId)?.order ?? null,
          title: getCourse.modules.find(m => m.moduleId === moduleId)?.name ?? null,
          description: getCourse.modules.find(m => m.moduleId === moduleId)?.description ?? null,
        },
      },
      outcome: {
        status: OutComeStatus.SUCCESS,
      },
    });
    return {
      message: `Module ${moduleId} deleted in version ${versionId}`,
    };
  }
}

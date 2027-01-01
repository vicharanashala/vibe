import {ContainerModule} from 'inversify';
import {USERS_TYPES} from './types.js';
import {EnrollmentRepository} from '#root/shared/database/providers/mongo/repositories/EnrollmentRepository.js';
import {ProgressRepository} from '#root/shared/database/providers/mongo/repositories/ProgressRepository.js';
import {StudyViewRepository} from '#root/shared/database/providers/mongo/repositories/StudyViewRepository.js';
import {StudyQuizResultRepository} from '#root/shared/database/providers/mongo/repositories/StudyQuizResultRepository.js';
import {StudyProgressService} from './services/StudyProgressService.js';
import {EnrollmentController} from './controllers/EnrollmentController.js';
import {ProgressController} from './controllers/ProgressController.js';
import {UserController} from './controllers/UserController.js';
import {UserActivityEventController} from './controllers/UserActivityEventController.js';
import {IntegrationController} from './controllers/IntegrationController.js';
import {JobsController} from './controllers/JobsController.js';
import {ApiKeyAuthMiddleware} from '#root/shared/middleware/ApiKeyAuthMiddleware.js';
import {EnrollmentService} from './services/EnrollmentService.js';
import {ProgressService} from './services/ProgressService.js';
import {UserService} from './services/UserService.js';
import {UserActivityEventService} from './services/UserActivityEventService.js';

export const usersContainerModule = new ContainerModule(options => {
  // Repositories
  options 
    .bind(USERS_TYPES.ProgressRepo)
    .to(ProgressRepository)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.EnrollmentRepo)
    .to(EnrollmentRepository)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.StudyViewRepo)
    .to(StudyViewRepository)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.StudyQuizResultRepo)
    .to(StudyQuizResultRepository)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.StudyProgressService)
    .to(StudyProgressService)
    .inSingletonScope();

  // Services
  options
    .bind(USERS_TYPES.EnrollmentService)
    .to(EnrollmentService)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.ProgressService)
    .to(ProgressService)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.UserService)
    .to(UserService)
    .inSingletonScope();
  options
    .bind(USERS_TYPES.UserActivityEventService)
    .to(UserActivityEventService)
    .inSingletonScope();

  // Controllers
  options.bind(ProgressController).toSelf().inSingletonScope();
  options.bind(EnrollmentController).toSelf().inSingletonScope();
  options.bind(UserController).toSelf().inSingletonScope();
  options.bind(UserActivityEventController).toSelf().inSingletonScope();
  options.bind(IntegrationController).toSelf().inSingletonScope();
  options.bind(JobsController).toSelf().inSingletonScope();

  // Middleware
  options.bind(ApiKeyAuthMiddleware).toSelf().inSingletonScope();
});

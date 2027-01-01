import {ContainerModule} from 'inversify';
import {
  MongoDatabase,
  UserRepository,
  HttpErrorHandler,
  SettingRepository,
} from '#shared/index.js';
import { AuditTrailsHandler } from './shared/middleware/auditTrails.js';
import {RateLimitMiddleware} from './shared/middleware/RateLimitMiddleware.js';
import {GLOBAL_TYPES} from './types.js';
import {dbConfig} from './config/db.js';
import {CourseRepository} from '#shared/database/providers/mongo/repositories/CourseRepository.js';
import {SlotBookingRepository} from '#shared/database/providers/mongo/repositories/SlotBookingRepository.js';
import { FirebaseAuthService } from './modules/auth/services/FirebaseAuthService.js';
import { ProgressService } from './modules/users/services/ProgressService.js';
import { EnrollmentService } from './modules/users/services/EnrollmentService.js';
import { CohortScopeService } from './shared/functions/cohortScope.js';



export const sharedContainerModule = new ContainerModule(options => {
  const uri = dbConfig.url;
  const dbName = dbConfig.dbName;

  options.bind(GLOBAL_TYPES.uri).toConstantValue(uri);
  options.bind(GLOBAL_TYPES.dbName).toConstantValue(dbName);

  // Auth
  options.bind(FirebaseAuthService).toSelf().inSingletonScope();
  options.bind(ProgressService).toSelf().inSingletonScope();
  options.bind(EnrollmentService).toSelf().inSingletonScope();
  options.bind(CohortScopeService).toSelf().inSingletonScope();
  // Database
  options.bind(GLOBAL_TYPES.Database).to(MongoDatabase).inSingletonScope();

  // Repositories
  options.bind(GLOBAL_TYPES.UserRepo).to(UserRepository).inSingletonScope();
  options.bind(GLOBAL_TYPES.CourseRepo).to(CourseRepository).inSingletonScope();
  options
    .bind(GLOBAL_TYPES.SettingRepo)
    .to(SettingRepository)
    .inSingletonScope();
  options
    .bind(GLOBAL_TYPES.SlotBookingRepo)
    .to(SlotBookingRepository)
    .inSingletonScope();

  // Other
  options.bind(HttpErrorHandler).toSelf().inSingletonScope();
  options.bind(AuditTrailsHandler).toSelf().inSingletonScope();
  options.bind(RateLimitMiddleware).toSelf().inSingletonScope();
}); 


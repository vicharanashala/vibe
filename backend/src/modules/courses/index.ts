import {authContainerModule} from '#auth/container.js';
import {sharedContainerModule} from '#root/container.js';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {authorizationChecker, HttpErrorHandler} from '#shared/index.js';
import {Container, ContainerModule} from 'inversify';
import {RoutingControllersOptions, useContainer} from 'routing-controllers';
import {coursesContainerModule} from './container.js';
import {
  CourseController,
  CourseTransferController,
  CourseVersionController,
  ItemController,
  ModuleController,
  SectionController,
} from './controllers/index.js';
import {usersContainerModule} from '../users/container.js';
import {quizzesContainerModule} from '../quizzes/container.js';
import {
  COURSE_TRANSFER_VALIDATORS,
  COURSE_VALIDATORS,
  COURSEVERSION_VALIDATORS,
  ITEM_VALIDATORS,
  MODULE_VALIDATORS,
  SECTION_VALIDATORS,
  STRICT_MODE_VALIDATORS,
  STUDY_MODE_VALIDATORS,
  AVAILABILITY_VALIDATORS,
} from './classes/validators/index.js';
import {notificationsContainerModule} from '../notifications/container.js';

export const coursesContainerModules: ContainerModule[] = [
  coursesContainerModule,
  sharedContainerModule,
  authContainerModule,
  usersContainerModule,
  quizzesContainerModule,
  notificationsContainerModule
];

export const coursesModuleControllers: Function[] = [
  CourseController,
  CourseVersionController,
  ModuleController,
  SectionController,
  ItemController,
  CourseTransferController,
];

export async function setupCoursesContainer(): Promise<void> {
  const container = new Container();
  await container.load(...coursesContainerModules);
  const inversifyAdapter = new InversifyAdapter(container);
  useContainer(inversifyAdapter);
}

export const coursesModuleOptions: RoutingControllersOptions = {
  controllers: coursesModuleControllers,
  middlewares: [HttpErrorHandler],
  defaultErrorHandler: false,
  authorizationChecker: authorizationChecker,
  validation: true,
};

export const coursesModuleValidators: Function[] = [
  ...COURSE_VALIDATORS,
  ...COURSEVERSION_VALIDATORS,
  ...ITEM_VALIDATORS,
  ...MODULE_VALIDATORS,
  ...SECTION_VALIDATORS,
  ...STUDY_MODE_VALIDATORS,
  ...STRICT_MODE_VALIDATORS,
  ...AVAILABILITY_VALIDATORS,
  ...COURSE_TRANSFER_VALIDATORS
]
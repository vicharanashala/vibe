import {Container, ContainerModule} from 'inversify';
import {RoutingControllersOptions, useContainer} from 'routing-controllers';
import {sharedContainerModule} from '#root/container.js';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {authContainerModule} from '../auth/container.js';
import {supportChatContainerModule} from './container.js';
// The lesson-chat service reuses ItemService for lesson retrieval and its
// enrollment/progression/archived/time-slot authorization checks, so the
// support-chat container has to carry the modules ItemService depends on.
// Previously this container only loaded shared + auth, which left those
// services unresolvable when supportChat ran as its own APP_MODULE.
import {coursesContainerModule} from '../courses/container.js';
import {usersContainerModule} from '../users/container.js';
import {quizzesContainerModule} from '../quizzes/container.js';
import {settingContainerModule} from '../setting/container.js';
import {projectsContainerModule} from '../projects/container.js';
import {smartBloomContainerModule} from '../smartBloom/container.js';
// CourseRepository (used by ItemService and LessonChatService) also injects the
// enrollment, progress, anomaly, course-registration, project, report and invite
// repositories, while TimeSlotService needs EnrollmentService. Register those
// leaf modules too so lesson chat also resolves when supportChat is the
// standalone APP_MODULE. In APP_MODULE=all these are de-duplicated by identity.
import {anomaliesContainerModule} from '../anomalies/container.js';
import {reportsContainerModule} from '../reports/container.js';
import {courseRegistrationContainerModule} from '../courseRegistration/container.js';
import {hpSystemContainerModule} from '../hpSystem/container.js';
import {notificationsContainerModule} from '../notifications/container.js';
import {AdminController, ChatController} from './controllers/index.js';
import {
  AdminDashboardQuery,
  AdminFAQListQuery,
  AdminQuestionsQuery,
  AdminResponseBody,
  ChatHistoryQuery,
  ChatMessageBody,
  ChatMessageQuery,
  CreateFAQBody,
  EscalateQuestionBody,
  FAQPathParams,
  FAQSearchQuery,
  LessonChatBody,
  LessonChatContextDto,
  RateQuestionBody,
  SupportChatContextDto,
  SupportQuestionPathParams,
  UpdateFAQBody,
} from './classes/validators/SupportChatValidators.js';

export const supportChatContainerModules: ContainerModule[] = [
  supportChatContainerModule,
  sharedContainerModule,
  authContainerModule,
  coursesContainerModule,
  usersContainerModule,
  quizzesContainerModule,
  settingContainerModule,
  projectsContainerModule,
  smartBloomContainerModule,
  notificationsContainerModule,
  courseRegistrationContainerModule,
  anomaliesContainerModule,
  reportsContainerModule,
  hpSystemContainerModule,
];

export const supportChatModuleControllers: Function[] = [
  ChatController,
  AdminController,
];

export async function setupSupportChatContainer(): Promise<void> {
  const container = new Container();
  await container.load(...supportChatContainerModules);
  const inversifyAdapter = new InversifyAdapter(container);
  useContainer(inversifyAdapter);
}

export const supportChatModuleOptions: RoutingControllersOptions = {
  controllers: supportChatModuleControllers,
  middlewares: [],
  defaultErrorHandler: true,
  authorizationChecker: async function () {
    return true;
  },
  validation: true,
};

export const supportChatModuleValidators: Function[] = [
  SupportChatContextDto,
  ChatMessageBody,
  ChatMessageQuery,
  ChatHistoryQuery,
  LessonChatContextDto,
  LessonChatBody,
  SupportQuestionPathParams,
  RateQuestionBody,
  EscalateQuestionBody,
  FAQSearchQuery,
  AdminDashboardQuery,
  AdminQuestionsQuery,
  AdminResponseBody,
  FAQPathParams,
  AdminFAQListQuery,
  CreateFAQBody,
  UpdateFAQBody,
];

export * from './abilities/index.js';
export * from './classes/validators/SupportChatValidators.js';
export * from './controllers/index.js';
export * from './services/index.js';
export * from './repositories/providers/mongodb/index.js';
export * from './types.js';
export * from './container.js';

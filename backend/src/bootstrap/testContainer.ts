import { Container, ContainerModule } from 'inversify';
import { useContainer } from 'routing-controllers';
import { InversifyAdapter } from '#root/inversify-adapter.js';
import { setContainer } from '#root/bootstrap/loadModules.js';

import { sharedContainerModule } from '#root/container.js';
import { announcementsContainerModule } from '#root/modules/announcements/container.js';
import { anomaliesContainerModule } from '#root/modules/anomalies/container.js';
import { auditTrailsContainerModule } from '#root/modules/auditTrails/container.js';
import { authContainerModule } from '#root/modules/auth/container.js';
import { courseRegistrationContainerModule } from '#root/modules/courseRegistration/container.js';
import { coursesContainerModule } from '#root/modules/courses/container.js';
import { ejectionPolicyContainerModule } from '#root/modules/ejectionPolicy/container.js';
import { emotionsContainerModule } from '#root/modules/emotions/container.js';
import { genAIContainerModule } from '#root/modules/genAI/container.js';
import { hpSystemContainerModule } from '#root/modules/hpSystem/container.js';
import { notificationsContainerModule } from '#root/modules/notifications/container.js';
import { projectsContainerModule } from '#root/modules/projects/container.js';
import { quizzesContainerModule } from '#root/modules/quizzes/container.js';
import { reportsContainerModule } from '#root/modules/reports/container.js';
import { settingContainerModule } from '#root/modules/setting/container.js';
import { studentQuestionsContainerModule } from '#root/modules/studentQuestions/container.js';
import { usersContainerModule } from '#root/modules/users/container.js';
import { GLOBAL_TYPES } from '#root/types.js';
import { MongoDatabase } from '#shared/index.js';
import { vi } from 'vitest';
import admin from 'firebase-admin';

export const allAppContainerModules: ContainerModule[] = [
  sharedContainerModule,
  announcementsContainerModule,
  anomaliesContainerModule,
  auditTrailsContainerModule,
  authContainerModule,
  courseRegistrationContainerModule,
  coursesContainerModule,
  ejectionPolicyContainerModule,
  emotionsContainerModule,
  genAIContainerModule,
  hpSystemContainerModule,
  notificationsContainerModule,
  projectsContainerModule,
  quizzesContainerModule,
  reportsContainerModule,
  settingContainerModule,
  studentQuestionsContainerModule,
  usersContainerModule,
];

export async function setupTestContainer(): Promise<Container> {
  // Mock Firebase Auth admin SDK to prevent ECONNREFUSED when emulator is not running
  vi.spyOn(admin, 'auth').mockReturnValue({
    createUser: async (params: any) => {
      return {
        uid: 'mock-uid-' + Date.now() + Math.random().toString(36).substring(2, 9),
        email: params.email,
        displayName: params.displayName,
      };
    },
    verifyIdToken: async (token: string) => {
      return {
        uid: 'mock-uid',
        email: 'mock-email@example.com',
      };
    },
    getUser: async (uid: string) => {
      return {
        uid,
        email: 'mock-email@example.com',
        displayName: 'Mock User',
      };
    },
    updateUser: async (uid: string, params: any) => {
      return {
        uid,
        ...params,
      };
    },
  } as any);

  const container = new Container();
  await container.load(...allAppContainerModules);
  const inversifyAdapter = new InversifyAdapter(container);
  useContainer(inversifyAdapter);
  setContainer(container);

  const db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
  await db.connect();

  return container;
}

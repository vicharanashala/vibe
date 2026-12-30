import { Container, ContainerModule } from 'inversify';
import { useContainer } from 'routing-controllers';
import { authContainerModule } from '#auth/container.js';
import { sharedContainerModule } from '#root/container.js';
import { InversifyAdapter } from '#root/inversify-adapter.js';
import { RecordEventsBody } from './classes/validators/EngagementValidators.js';
import { engagementContainerModule } from './container.js';
import { EngagementController } from './controllers/EngagementController.js';

export const engagementModuleControllers: Function[] = [EngagementController];
export const engagementModuleValidators: Function[] = [RecordEventsBody];
export const engagementContainerModules: ContainerModule[] = [
  engagementContainerModule,
  sharedContainerModule,
  authContainerModule,
];

export async function setupEngagementContainer(): Promise<void> {
  const container = new Container();
  await container.load(...engagementContainerModules);
  useContainer(new InversifyAdapter(container));
}

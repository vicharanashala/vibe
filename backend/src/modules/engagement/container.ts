import { ContainerModule } from 'inversify';
import { EngagementController } from './controllers/EngagementController.js';
import { MemoryEngagementStore } from './repositories/MemoryEngagementStore.js';
import { MongoEngagementStore } from './repositories/MongoEngagementStore.js';
import { EngagementService } from './services/EngagementService.js';
import { ENGAGEMENT_TYPES } from './types.js';

export const engagementContainerModule = new ContainerModule(options => {
  const store =
    process.env.ENGAGEMENT_STORE === 'memory' ? MemoryEngagementStore : MongoEngagementStore;
  options.bind(ENGAGEMENT_TYPES.Store).to(store).inSingletonScope();
  options.bind(ENGAGEMENT_TYPES.Service).to(EngagementService).inSingletonScope();
  options.bind(EngagementController).toSelf().inSingletonScope();
});

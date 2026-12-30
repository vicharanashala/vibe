import { AbilityBuilder, createMongoAbility, subject } from '@casl/ability';
import { inject, injectable } from 'inversify';
import {
  Authorized,
  Body,
  ForbiddenError,
  Get,
  HttpCode,
  JsonController,
  Param,
  Post,
} from 'routing-controllers';
import { OpenAPI } from 'routing-controllers-openapi';
import { Ability } from '#root/shared/functions/AbilityDecorator.js';
import { AuthenticatedUser } from '#root/shared/interfaces/models.js';
import { RecordEventsBody } from '../classes/validators/EngagementValidators.js';
import { EngagementService } from '../services/EngagementService.js';
import { ENGAGEMENT_TYPES } from '../types.js';

/**
 * Owners see their own sessions, staff see sessions in their course.
 * Cohort-scoped staff are refused because sessions do not record a cohort.
 */
export function getEngagementAbility(user: AuthenticatedUser) {
  const { can, build } = new AbilityBuilder<any>(createMongoAbility);
  if (user.globalRole === 'admin') can('manage', 'EngagementSession');
  can(['view', 'create'], 'EngagementSession', { userId: user.userId });
  for (const e of user.enrollments) {
    if (e.role === 'STUDENT' || e.cohortIds) continue;
    can('view', 'EngagementSession', { courseId: e.courseId, versionId: e.versionId });
  }
  return build();
}

@OpenAPI({ tags: ['Engagement'] })
@injectable()
@JsonController('/engagement')
export class EngagementController {
  constructor(@inject(ENGAGEMENT_TYPES.Service) private readonly service: EngagementService) {}

  @OpenAPI({ summary: 'Store engagement events for your own lesson session' })
  @Post('/events')
  @HttpCode(201)
  @Authorized()
  async record(
    @Body() body: RecordEventsBody,
    @Ability(getEngagementAbility) { authenticatedUser },
  ) {
    const { events, ...session } = body;
    const enrolled = authenticatedUser.enrollments.some(
      e => e.courseId === session.courseId && e.versionId === session.versionId,
    );
    if (!enrolled) throw new ForbiddenError('You are not enrolled in this course');
    return this.service.record({ ...session, userId: authenticatedUser.userId }, events);
  }

  @OpenAPI({ summary: 'Score, breakdown and timeline of one session' })
  @Get('/sessions/:sessionId/summary')
  @Authorized()
  async summary(
    @Param('sessionId') sessionId: string,
    @Ability(getEngagementAbility) { ability },
  ) {
    const session = await this.service.getSession(sessionId);
    if (!ability.can('view', subject('EngagementSession', { ...session }))) {
      throw new ForbiddenError('You cannot view this session');
    }
    return this.service.summarise(session);
  }
}

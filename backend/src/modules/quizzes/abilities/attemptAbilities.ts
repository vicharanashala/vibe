
import { AbilityBuilder, MongoAbility } from '@casl/ability';
import {AuthenticatedUser} from '#root/shared/interfaces/models.js';
import {AttemptScope, createAbilityBuilder} from './types.js';

// Actions
export enum AttemptActions {
  Start = 'start',
  View = 'view',
  Save = 'save',
  Submit = 'submit',
}

const TAKE_QUIZ = [
  AttemptActions.Start,
  AttemptActions.Save,
  AttemptActions.Submit,
];

// Subjects
export type AttemptSubjectType = AttemptScope | 'Attempt';

// Actions
export type AttemptActionsType = AttemptActions | 'manage';

// Abilities
export type AttemptAbility = [AttemptActionsType, AttemptSubjectType];

/**
 * Setup attempt abilities for a specific role
 */
export async function setupAttemptAbilities(
  builder: AbilityBuilder<any>,
  user: AuthenticatedUser,
) {
  const {can} = builder;

  if (user.globalRole === 'admin') {
    can('manage', 'Attempt');
    return;
  }

  // Who may take a quiz depends only on enrollment. Lesson order, locks and the
  // attempt limit are checked when the attempt starts.
  for (const enrollment of user.enrollments) {
    if (enrollment.status === 'INACTIVE') continue;
    const courseBounded = {courseId: enrollment.courseId};
    const courseVersionBounded = {
      courseId: enrollment.courseId,
      versionId: enrollment.versionId,
    };

    switch (enrollment.role) {
      // Instructor == admin, scoped to their own courses.
      case 'INSTRUCTOR':
      case 'MANAGER':
        can('manage', 'Attempt', courseBounded);
        break;
      case 'TA':
        can(AttemptActions.View, 'Attempt', courseVersionBounded);
        can(TAKE_QUIZ, 'Attempt', courseVersionBounded);
        break;
      case 'STUDENT':
      case 'STAFF':
        can(TAKE_QUIZ, 'Attempt', courseVersionBounded);
        break;
    }
  }
}

/**
 * Get attempt abilities for a user - can be directly used by controllers
 */
export async function getAttemptAbility(
  user: AuthenticatedUser,
): Promise<MongoAbility<any>> {
  const builder = createAbilityBuilder();
  await setupAttemptAbilities(builder, user);
  return builder.build();
}

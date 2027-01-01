import {AuthenticatedUser} from '#root/shared/interfaces/models.js';

/**
 * The cohort a quiz attempt is recorded in. Attempts are counted per cohort, so
 * a student's attempt goes to a cohort they are enrolled in, whatever the
 * request says: clients can hold an outdated cohort, so that isn't an error.
 * A request without a cohort stays without one.
 */
export function resolveAttemptCohort(
  user: AuthenticatedUser,
  versionId: string,
  requestedCohortId?: string,
): string | undefined {
  if (!requestedCohortId) return requestedCohortId;
  const enrollments = user.enrollments.filter(
    e => e.versionId === versionId && e.status !== 'INACTIVE',
  );
  // Admins and course staff have no cohort of their own.
  if (!enrollments.length || enrollments.some(e => e.role !== 'STUDENT')) {
    return requestedCohortId;
  }
  const own = enrollments.flatMap(e => e.cohortIds ?? []);
  return own.includes(requestedCohortId) ? requestedCohortId : own[0];
}

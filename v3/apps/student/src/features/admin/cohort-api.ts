import { useQuery, useQueryClient, useMutation, type QueryClient } from '@tanstack/react-query';
import { unwrap } from '@vibe/api';

import { courseKeys, useCourseVersion } from '@/features/courses/queries';
import { api } from '@/lib/api';

import { normalizeGlobalRole, useStudioAccess, useTaughtCourses, type CourseEnrollment } from './queries';

/** A class or section inside a course version. The backend stores names in lower case. */
export interface CohortOption {
  id: string;
  name: string;
}

export interface Cohort extends CohortOption {
  createdAt?: string;
  /** Whether students can pick it on the registration page. */
  isActive: boolean;
}

/** The backend has no page limit here; this is more than any course has. */
const ALL_COHORTS = 500;
export const COHORT_NAME_MAX = 49;

export const byCohortName = (a: CohortOption, b: CohortOption) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

const cohortsKey = (versionId: string) => ['admin', 'cohorts', versionId] as const;

/**
 * The cohorts the signed-in person may work with, by name. They come with the
 * course version, where the backend has already left out the ones an instructor
 * isn't assigned to.
 */
export function useCohortOptions(versionId: string): CohortOption[] {
  const version = useCourseVersion(versionId);
  return [...(version.data?.cohortDetails ?? [])].sort(byCohortName);
}

/** What the signed-in person may do with this version's cohorts, following the backend's own rules. */
export function useCohortRights(versionId: string) {
  const { isAdmin, profile } = useStudioAccess();
  const taught = useTaughtCourses(profile.isSuccess && !isAdmin);
  const roles = (taught.data ?? []).flatMap((c) => c.roles?.[versionId] ?? []);
  const isManager = roles.includes('MANAGER');
  return {
    /** Create, rename and delete cohorts. The backend lets instructors do this too. */
    canEditCohorts: isAdmin || isManager || roles.includes('INSTRUCTOR'),
    /** Choose which cohorts an instructor sees. The backend keeps this to managers. */
    canManage: isAdmin || isManager,
    /** Put students who have no cohort into one. TAs can only look. */
    canAddStudents: isAdmin || isManager || roles.includes('INSTRUCTOR'),
    /** Only admins may invite an instructor to every cohort at once. */
    canInviteToAll: isAdmin,
  };
}

/** Every cohort of the version, with its settings (for managing them). */
export function useCohorts(courseId: string, versionId: string, enabled = true) {
  return useQuery({
    queryKey: cohortsKey(versionId),
    enabled,
    queryFn: async () => {
      const raw = unwrap(
        await api.GET('/api/courses/{courseId}/versions/{versionId}/cohorts', {
          params: { path: { courseId, versionId }, query: { page: 1, limit: ALL_COHORTS } as never },
        }),
      ) as unknown as { cohorts?: Cohort[] };
      // The backend leaves `cohorts` out when there are none.
      return [...(raw.cohorts ?? [])].sort(byCohortName);
    },
  });
}

function refreshCohorts(queryClient: QueryClient, courseId: string, versionId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: cohortsKey(versionId) }),
    queryClient.invalidateQueries({ queryKey: courseKeys.version(versionId) }),
    queryClient.invalidateQueries({ queryKey: ['admin', 'enrollments', courseId, versionId] }),
  ]);
}

export function useCreateCohort(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      unwrap(
        await api.POST('/api/courses/{courseId}/versions/{versionId}/cohorts', {
          params: { path: { courseId, versionId } },
          body: { newCohortName: name },
        }),
      ),
    onSuccess: () => refreshCohorts(queryClient, courseId, versionId),
  });
}

export function useUpdateCohort(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ cohortId, name, isActive }: { cohortId: string; name?: string; isActive?: boolean }) =>
      unwrap(
        await api.PATCH('/api/courses/{courseId}/versions/{versionId}/cohorts/{cohortId}', {
          params: { path: { courseId, versionId, cohortId } },
          body: { ...(name !== undefined && { newCohortName: name }), ...(isActive !== undefined && { isActive }) },
        }),
      ),
    onSuccess: () => refreshCohorts(queryClient, courseId, versionId),
  });
}

/**
 * Deletes a cohort. If invites to it are still waiting, the backend deletes
 * nothing and answers with their number; call again with `cancelInvites`.
 */
export function useDeleteCohort(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ cohortId, cancelInvites }: { cohortId: string; cancelInvites: boolean }) =>
      unwrap(
        await api.DELETE('/api/courses/{courseId}/versions/{versionId}/cohorts/{cohortId}', {
          params: {
            path: { courseId, versionId, cohortId },
            query: (cancelInvites ? { confirmCancelInvites: true } : {}) as never,
          },
        }),
      ) as unknown as { requiresConfirmation?: boolean; pendingInviteCount?: number },
    onSuccess: (result) =>
      result.requiresConfirmation ? undefined : refreshCohorts(queryClient, courseId, versionId),
  });
}

/** Puts students who have no cohort yet into one (see canBeAddedToCohort for who). */
export function useAddToCohort(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ enrollmentIds, cohortId }: { enrollmentIds: string[]; cohortId: string }) =>
      unwrap(
        await api.POST('/api/courses/{courseId}/versions/{versionId}/move-to-cohort', {
          params: { path: { courseId, versionId } },
          body: { enrollmentIds, targetCohortId: cohortId },
        }),
      ),
    onSuccess: () => refreshCohorts(queryClient, courseId, versionId),
  });
}

/** Sets which cohorts an instructor sees. An empty list means all of them. */
export function useAssignCohorts(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, cohortIds }: { userId: string; cohortIds: string[] }) =>
      unwrap(
        await api.PATCH('/api/users/{userId}/enrollments/courses/{courseId}/versions/{versionId}/cohorts', {
          params: { path: { userId, courseId, versionId } },
          body: { cohortIds },
        }),
      ),
    onSuccess: () => refreshCohorts(queryClient, courseId, versionId),
  });
}

/** Admins, managers and TAs always see every cohort, so assigning them one would do nothing. */
export function canBeAssignedCohorts(e: CourseEnrollment) {
  return e.role === 'INSTRUCTOR' && normalizeGlobalRole(e.user.roles) !== 'admin';
}

/** A student outside every cohort who has already done some of the course. */
export function startedWithoutCohort(e: CourseEnrollment) {
  const started = !!e.progress || !!e.completedItemsCount || !!e.studyProgress?.studiedItems;
  return e.role === 'STUDENT' && !e.cohortId && started;
}

/**
 * Only students with no cohort and no progress. The backend files progress
 * under the cohort it was made in, so lessons done before joining (or in
 * another cohort) stop counting together with the ones done after.
 */
export function canBeAddedToCohort(e: CourseEnrollment) {
  return e.role === 'STUDENT' && !e.cohortId && !!e.id && !startedWithoutCohort(e);
}

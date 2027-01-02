import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '@vibe/api';

import { api } from '@/lib/api';

/**
 * Shapes below follow what the backend actually returns (captured in
 * src/test/fixtures). Where the OpenAPI spec is incomplete — e.g. the
 * enrollment list adds percentCompleted/completedItems in its aggregation —
 * these local types are the source of truth for the UI.
 */
export interface EnrollmentSummary {
  _id: string;
  courseId: string;
  courseVersionId: string;
  role: string;
  status: 'ACTIVE' | 'INACTIVE';
  enrollmentDate: string;
  course: { name: string; description?: string; updatedAt?: string };
  percentCompleted?: number;
  completedItems?: number;
  contentCounts?: { totalItems?: number };
  cohortId?: string | null;
  cohortName?: string | null;
  hasNewItemsAfterCompletion?: boolean;
}

export interface EnrollmentPage {
  enrollments: EnrollmentSummary[];
  totalDocuments: number;
  totalPages: number;
  currentPage: number;
  activeCount: number;
  archivedCount: number;
}

export interface CourseSection {
  sectionId: string;
  name: string;
  description?: string;
  order: string;
  isHidden?: boolean;
  isDeleted?: boolean;
  /** Own study-mode setting; absent/null inherits from the module. */
  studyModeEnabled?: boolean | null;
  /** Own strict-mode setting; absent/null inherits from the module. */
  strictModeEnabled?: boolean | null;
  /** Own lock setting; absent/null inherits from the module. */
  isLocked?: boolean | null;
  /** Saved in neither study nor strict mode (legacy data, reported to teachers). */
  noModeAvailable?: boolean;
}

export interface CourseModule {
  moduleId: string;
  name: string;
  description?: string;
  order: string;
  isHidden?: boolean;
  isDeleted?: boolean;
  /** Own study-mode setting; absent/null means study mode is allowed unless a section or item says otherwise. */
  studyModeEnabled?: boolean | null;
  /** Own strict-mode setting; absent/null means included in strict mode unless a section or item says otherwise. */
  strictModeEnabled?: boolean | null;
  /** Own lock setting; absent/null means open unless a section or lesson says otherwise. */
  isLocked?: boolean | null;
  /** Saved in neither study nor strict mode (legacy data, reported to teachers). */
  noModeAvailable?: boolean;
  sections: CourseSection[];
}

export interface CourseVersion {
  _id: string;
  courseId: string;
  version: string;
  description?: string;
  versionStatus?: 'active' | 'archived';
  /** Which modes the course is offered in; missing means both (see courseModeOf). */
  courseMode?: 'both' | 'strict' | 'study';
  modules: CourseModule[];
  totalItems?: number;
  itemCounts?: Partial<Record<'VIDEO' | 'QUIZ' | 'BLOG' | 'PROJECT' | 'FEEDBACK', number>>;
  /** Present when the version has cohorts. */
  cohortDetails?: { id: string; name: string }[];
}

export interface SectionItem {
  _id: string;
  type: string;
  name: string;
  order: string;
  isHidden?: boolean | null;
  isCompleted?: boolean;
  isOptional?: boolean;
  /** Own study-mode setting; absent/null inherits from the section. */
  studyModeEnabled?: boolean | null;
  /** Own strict-mode setting; absent/null inherits from the section. */
  strictModeEnabled?: boolean | null;
  /** Own lock setting; absent/null inherits from the section. */
  isLocked?: boolean | null;
  /** Saved in neither study nor strict mode (legacy data, reported by the backend). */
  noModeAvailable?: boolean;
}

export interface ProgressPercentage {
  completed: boolean;
  percentCompleted: number;
  totalItems: number;
  completedItems: number;
}

export interface CurrentPath {
  module: { id: string; name: string } | null;
  section: { id: string; name: string } | null;
  item: { id: string; name: string; type: string } | null;
  message?: string;
}

export interface ModuleProgress {
  moduleId: string;
  moduleName: string;
  totalItems: number;
  completedItems: number;
}

export const courseKeys = {
  enrollments: (tab: 'active' | 'archived', search: string) => ['enrollments', tab, search] as const,
  version: (versionId: string) => ['course-version', versionId] as const,
  sectionItems: (versionId: string, moduleId: string, sectionId: string) =>
    ['section-items', versionId, moduleId, sectionId] as const,
  percentage: (courseId: string, versionId: string) => ['progress', 'percentage', courseId, versionId] as const,
  currentPath: (courseId: string, versionId: string) => ['progress', 'current-path', courseId, versionId] as const,
  moduleProgress: (courseId: string, versionId: string) => ['progress', 'modules', courseId, versionId] as const,
  ethicsConsent: (courseId: string, versionId: string) => ['ethics-consent', courseId, versionId] as const,
  faceReference: (courseId: string, versionId: string, itemId?: string) =>
    ['face-reference', courseId, versionId, itemId] as const,
};

export function useEnrollments(tab: 'active' | 'archived' = 'active', search = '') {
  return useQuery({
    queryKey: courseKeys.enrollments(tab, search),
    queryFn: async () => {
      // `role` is required by the backend's EnrollmentFilterQuery - there's no "all
      // roles" option, so a user enrolled as INSTRUCTOR (e.g. via an admin invite)
      // was invisible here when only STUDENT was queried. This app only ever creates
      // STUDENT or INSTRUCTOR enrollments, so fetch both and merge.
      const [student, instructor] = await Promise.all(
        (['STUDENT', 'INSTRUCTOR'] as const).map(
          async (role) =>
            unwrap(
              await api.GET('/api/users/enrollments', {
                params: { query: { page: 1, limit: 50, role, tab, search } },
              }),
            ) as unknown as EnrollmentPage,
        ),
      );
      // One entry per course version: someone enrolled in both roles keeps the
      // STUDENT one, which is the role that has progress here.
      const seen = new Set(student.enrollments.map((e) => e.courseVersionId));
      const extra = instructor.enrollments.filter((e) => !seen.has(e.courseVersionId));
      return {
        enrollments: [...student.enrollments, ...extra],
        totalDocuments: student.totalDocuments + instructor.totalDocuments,
        totalPages: Math.max(student.totalPages, instructor.totalPages),
        currentPage: 1,
        activeCount: student.activeCount + instructor.activeCount,
        archivedCount: student.archivedCount + instructor.archivedCount,
      } satisfies EnrollmentPage;
    },
  });
}

export function useCourseVersion(versionId: string) {
  return useQuery({
    queryKey: courseKeys.version(versionId),
    enabled: !!versionId,
    queryFn: async () =>
      unwrap(await api.GET('/api/courses/versions/{versionId}', { params: { path: { versionId } } })) as unknown as CourseVersion,
  });
}

export function useSectionItems(versionId: string, moduleId: string, sectionId: string, enabled = true) {
  return useQuery({
    queryKey: courseKeys.sectionItems(versionId, moduleId, sectionId),
    enabled,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/courses/versions/{versionId}/modules/{moduleId}/sections/{sectionId}/items', {
          params: { path: { versionId, moduleId, sectionId } },
        }),
      ) as unknown as SectionItem[],
  });
}

export function useProgressPercentage(courseId: string, versionId: string) {
  return useQuery({
    queryKey: courseKeys.percentage(courseId, versionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/users/progress/courses/{courseId}/versions/{versionId}/percentage', {
          params: { path: { courseId, versionId } },
        }),
      ) as unknown as ProgressPercentage,
  });
}

export function useCurrentPath(courseId: string, versionId: string) {
  return useQuery({
    queryKey: courseKeys.currentPath(courseId, versionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/users/progress/courses/{courseId}/versions/{versionId}/current-path', {
          params: { path: { courseId, versionId } },
        }),
      ) as unknown as CurrentPath,
  });
}

export function useModuleProgress(courseId: string, versionId: string) {
  return useQuery({
    queryKey: courseKeys.moduleProgress(courseId, versionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/users/progress/courses/{courseId}/versions/{versionId}/modules', {
          params: { path: { courseId, versionId } },
        }),
      ) as unknown as ModuleProgress[],
  });
}

export function useEthicsConsent(courseId: string, versionId: string) {
  return useQuery({
    queryKey: courseKeys.ethicsConsent(courseId, versionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/users/enrollments/courses/{courseId}/versions/{versionId}/ethics-consent', {
          params: { path: { courseId, versionId } },
        }),
      ) as unknown as { signed: boolean; signedAt?: string },
  });
}

export interface FaceReference {
  label: string;
  profileImage: string | null;
  faceEmbedding: number[] | null;
}

/**
 * The embedding only comes back if faceRecognition resolves enabled for
 * `courseId`/`versionId` -- through `itemId`'s own override when supplied,
 * else the course-wide setting (resolveProctoringDetectors' precedence).
 */
export function useFaceReference(courseId: string, versionId: string, itemId?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: courseKeys.faceReference(courseId, versionId, itemId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/users/me/face-reference', { params: { query: { courseId, versionId, itemId } } }),
      ) as unknown as FaceReference,
  });
}

export function useUpdateFaceReference(courseId: string, versionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { profileImage: string; faceEmbedding: number[] }) => {
      const result = await api.PATCH('/api/users/me/face-reference', { body: input });
      // 409: they already have one, e.g. saved in another tab. Carry on with it.
      if (result.response.status !== 409) unwrap(result);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: courseKeys.faceReference(courseId, versionId) }),
  });
}

/** Sorts by the backend's lexicographic `order` keys and drops hidden/deleted entries. */
export function visibleInOrder<T extends { order: string; isHidden?: boolean | null; isDeleted?: boolean }>(list: T[]): T[] {
  return list.filter((x) => !x.isHidden && !x.isDeleted).sort((a, b) => a.order.localeCompare(b.order));
}

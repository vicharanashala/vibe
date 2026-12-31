import {
  Router,
  Route,
  RootRoute,
  redirect,
  createMemoryHistory,
  Outlet,
  NotFoundRoute,
  useNavigate
} from '@tanstack/react-router'
import { useAuthStore } from '@/store/auth-store'
import React, { Suspense, lazy, useEffect } from 'react'

const RouteFallback = () => (
  <div className="flex min-h-[40vh] w-full items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
  </div>
);

function lazyRoute<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
): React.FC<React.ComponentProps<T>> {
  const LazyComponent = lazy(loader);
  const Wrapped: React.FC<React.ComponentProps<T>> = (props) => (
    <Suspense fallback={<RouteFallback />}>
      <LazyComponent {...props} />
    </Suspense>
  );
  return Wrapped;
}


// Import pages and layouts
const AuthPage = lazyRoute(() => import('@/app/pages/auth-page'))
const TeacherLayout = lazyRoute(() => import('@/layouts/teacher-layout'))
const EjectionPoliciesPage = lazyRoute(() => import('../pages/teacher/ejection-policies'))
const StudentLayout = lazyRoute(() => import('@/layouts/student-layout'))
const StudentDashboard = lazyRoute(() => import("@/app/pages/student/dashboard"));
const StudentCourses = lazyRoute(() => import("@/app/pages/student/courses"));
const LearningAnalytics = lazyRoute(() => import("@/app/pages/student/analytics/LearningAnalytics"));
const StudentProfile = lazyRoute(() => import("@/app/pages/student/profile"));
const StudentAnnouncements = lazyRoute(() => import("../pages/student/announcements/StudentAnnouncements"));
const StudentMySubmissions = lazyRoute(() => import("../pages/student/StudentMySubmissions"));
const AddCoursePage = lazyRoute(() => import('@/app/pages/teacher/AddCoursePage'));
const TeacherProfile = lazyRoute(() => import("@/app/pages/teacher/profile"));
const AudioTranscripter = lazyRoute(() => import('@/app/pages/teacher/AudioTranscripter').then(m => ({ default: m.AudioTranscripter })))
const CoursePage = lazyRoute(() => import('@/app/pages/student/course-page'))
const TeacherCoursePage = lazyRoute(() => import("@/app/pages/teacher/teacher-course-page"));
const TeacherCoursesPage = lazyRoute(() => import('@/app/pages/teacher/course-page'))
const Editor = lazyRoute(() => import('@/app/pages/teacher/create-article'))
import { NotFoundComponent } from '@/components/not-found'
import { useCourseStore } from '@/store/course-store'
// import CourseEnrollments from '../pages/teacher/course-enrollments'
const CourseEnrollmentsContainer = lazyRoute(() => import('../pages/teacher/course-enrollments'))
const CourseEmotionAnalyticsPage = lazyRoute(() => import('../pages/teacher/course-emotion-analytics'))
const CourseVideosPage = lazyRoute(() => import('../pages/teacher/course-videos'))
const InvitePage = lazyRoute(() => import('../pages/teacher/invite'))
const GenerateSectionPage = lazyRoute(() => import('@/app/pages/teacher/create-job'))
const AISectionPage = lazyRoute(() => import('@/app/pages/teacher/AISectionPage'));
const FlaggedList = lazyRoute(() => import('../pages/teacher/FlaggedList'))
import StudentRouteGuard from '@/components/StudentRouteGuard'
const AiWorkflow = lazyRoute(() => import('../pages/teacher/AiWorkflow'))
const AnomaliesList = lazyRoute(() => import('../pages/teacher/AnomaliesList'))
// import CourseInstructors from '../pages/teacher/course-instructors'
const RegisteredUsers = lazyRoute(() => import('../pages/teacher/CourseRegistrationRequests'))
const StudentQuestionReview = lazyRoute(() => import('../pages/teacher/StudentQuestionReview'))
const ReflectionReview = lazyRoute(() => import('../pages/teacher/ReflectionReview'))
const CourseRegistration = lazyRoute(() => import('../pages/student/CourseRegistration'))
const CourseIssueReports = lazyRoute(() => import('../pages/student/FlagResponse'))
// import LoginPage from '../pages/LoginPage'
const FeedbackFormEditor = lazyRoute(() => import('../pages/teacher/FeedbackFormEditor'))
const TeacherAnnouncements = lazyRoute(() => import('../pages/teacher/announcements'))
const Leaderboard = lazyRoute(() => import('../pages/student/leaderboard'))
const ForgotPasswordPage = lazyRoute(() => import('../pages/ForgotPasswordPage'))
const ResetPasswordPage = lazyRoute(() => import('../pages/ResetPasswordPage'))
const StudentLogin = lazyRoute(() => import('../pages/student/StudentLogin'))
const TeacherLogin = lazyRoute(() => import('../pages/teacher/TeacherLogin'))
const SelectRolePage = lazyRoute(() => import('../pages/SelectRolePage'))
const ShareLinkLanding = lazyRoute(() => import('../pages/shared/ShareLinkLanding'))
const ShareVideoPage = lazyRoute(() => import('../pages/teacher/share-video'))
const AuditPage = lazyRoute(() => import('../pages/teacher/AuditPage'))
const ConfigureCohorts = lazyRoute(() => import('../pages/teacher/configure-cohorts'))

const HpSystemVersions = lazyRoute(() => import('../pages/teacher/hp-system/HpSystemPage'))
const HpSystemCohorts = lazyRoute(() => import('../pages/teacher/hp-system/CohortsList'))
const HpSystemDashboard = lazyRoute(() => import('../pages/teacher/hp-system/CohortDetails'))
const CreateHpActivityPage = lazyRoute(() => import('../pages/teacher/hp-system/create-activity'))
const StudentLedgerPage = lazyRoute(() => import('../pages/teacher/hp-system/student-ledger'))
const StudentSubmissionsPage = lazyRoute(() => import('../pages/teacher/hp-system/student-submissions'))
const SubmissionDetailsPage = lazyRoute(() => import('../pages/teacher/hp-system/submission-details'))
const StudentCohorts = lazyRoute(() => import('@/app/pages/student/hp-system/cohorts'))
const StudentActivities = lazyRoute(() => import('@/app/pages/student/hp-system/activities'))
const StudentSubmissions = lazyRoute(() => import('@/app/pages/student/hp-system/submissions'))
const StudentMyLedgerPage = lazyRoute(() => import('@/app/pages/student/hp-system/student-ledger'))
const StudentActivityDetail = lazyRoute(() => import('@/app/pages/student/hp-system/activity-detail'))
import { StudentHpGuard } from '@/components/hp-system/StudentHpGuard'
const NotificationsPage = lazyRoute(() => import('@/app/pages/shared/NotificationsPage'))
const SupportDashboard = lazyRoute(() => import('@/app/pages/teacher/support-dashboard'))

// Root route with error and notFound handling
const rootRoute = new RootRoute({
  component: () => <Outlet />,
  notFoundComponent: NotFoundComponent,
  errorComponent: ({ error }) => {
    console.error('Router error:', error);
    // reload page on error
    setTimeout(() => {
      // window.location.reload();
    }, 1000);
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center p-8 bg-red-50 rounded-lg shadow-lg max-w-md">
          <h1 className="text-2xl font-bold text-red-800 mb-4">Something went wrong. Please Reload if error Persists.</h1>
          <p className="text-red-600 mb-6">{error instanceof Error ? error.message : 'An unexpected error occurred'}</p>
          <button
            className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
            onClick={() => window.location.href = '/auth'}
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }
});

// Auth route - accessible only when NOT authenticated
const authRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/auth',
  component: AuthPage,
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    // Redirect to appropriate dashboard if already authenticated
    if (isAuthenticated && user?.role) {
      if (user.role === 'teacher') {
        throw redirect({ to: '/teacher' });
      } else if (user.role === 'student') {
        throw redirect({ to: '/student' });
      }
    }
  },
});
// Teacher Ejection Policies route
const teacherEjectionPoliciesRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/ejection-policies',
  component: EjectionPoliciesPage,
});

// Forgot Password route - accessible only when NOT authenticated
const forgotPasswordRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  component: ForgotPasswordPage,
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    // Redirect to appropriate dashboard if already authenticated
    if (isAuthenticated && user?.role) {
      if (user.role === 'teacher') {
        throw redirect({ to: '/teacher' });
      } else if (user.role === 'student') {
        throw redirect({ to: '/student' });
      }
    }
  },
});

// Reset Password route - accessible only when NOT authenticated
const resetPasswordRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    // Redirect to appropriate dashboard if already authenticated
    if (isAuthenticated && user?.role) {
      if (user.role === 'teacher') {
        throw redirect({ to: '/teacher' });
      } else if (user.role === 'student') {
        throw redirect({ to: '/student' });
      }
    }
  },
});

// Index route with redirect
const indexRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    // Redirect to appropriate dashboard or auth
    const { isAuthenticated, user } = useAuthStore.getState();
    if (isAuthenticated && user?.role) {
      if (user.role === 'teacher') {
        throw redirect({ to: '/teacher' });
      } else if (user.role === 'student') {
        throw redirect({ to: '/student' });
      }
    }
    // Default redirect to auth if not authenticated or role unknown
    throw redirect({ to: '/auth' });
  },
  component: () => null,
});

// Teacher layout route with auth check and role verification
const teacherLayoutRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/teacher',
  notFoundComponent: NotFoundComponent,
  beforeLoad: async () => {
    const { isAuthReady } = useAuthStore.getState();

    // If auth isn't ready, wait for it (max 5 seconds)
    if (!isAuthReady) {
      await new Promise<void>((resolve) => {
        const unsubscribe = useAuthStore.subscribe((state) => {
          if (state.isAuthReady) {
            unsubscribe();
            resolve();
          }
        });
        setTimeout(() => {
          unsubscribe();
          resolve();
        }, 5000);
      });
    }

    // Re-check auth state after waiting
    const currentState = useAuthStore.getState();
    if (!currentState.isAuthenticated) {
      throw redirect({ to: '/auth' });
    }

    // Role check - must be a teacher
    if (currentState.user?.role !== 'teacher') {
      if (currentState.user?.role === 'student') {
        throw redirect({ to: '/student' });
      } else {
        throw redirect({ to: '/auth' });
      }
    }
  },
  component: TeacherLayout,
});

// Student layout route with auth check and role verification
const studentLayoutRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/student',
  notFoundComponent: NotFoundComponent,
  beforeLoad: async () => {
    const { isAuthReady } = useAuthStore.getState();

    // If auth isn't ready, wait for it (max 5 seconds)
    if (!isAuthReady) {
      await new Promise<void>((resolve) => {
        const unsubscribe = useAuthStore.subscribe((state) => {
          if (state.isAuthReady) {
            unsubscribe();
            resolve();
          }
        });
        setTimeout(() => {
          unsubscribe();
          resolve();
        }, 5000);
      });
    }

    // Re-check auth state after waiting
    const currentState = useAuthStore.getState();
    if (!currentState.isAuthenticated) {
      throw redirect({ to: '/auth' });
    }
    // Role check - must be a student
    if (currentState.user?.role !== 'student') {
      if (currentState.user?.role === 'teacher') {
        throw redirect({ to: '/teacher' }); // Redirect teachers to their dashboard
      } else {
        throw redirect({ to: '/auth' }); // Redirect others to auth
      }
    }
  },
  component: StudentLayout
  ,
});

// Teacher dashboard route
// const teacherDashboardRoute = new Route({
//   getParentRoute: () => teacherLayoutRoute,
//   path: '/',
//   component: Dashboard,
// });

// Teacher profile route
const teacherProfileRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/profile',
  component: TeacherProfile,
});

const teacherAudioManagerRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/transcribe',
  component: AudioTranscripter,
});

const teacherViewCourseRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/teacher/courses/view',
  component: TeacherCoursePage, // View a specific course
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    if (!isAuthenticated) {
      throw redirect({ to: '/auth' });
    }

    // Ensure user is a teacher
    if (user?.role !== 'teacher') {
      throw redirect({ to: '/auth' });
    }

    // Ensure courseId and versionId are in zustand store
    const { currentCourse } = useCourseStore.getState();
    if (!currentCourse || !currentCourse.courseId || !currentCourse.versionId) {
      throw redirect({ to: '/teacher' });
    }
  },
});

// Teacher notifications route
const teacherNotificationsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/notifications',
  component: NotificationsPage,
});

// Teacher courses page route
const teacherCoursesPageRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/',
  component: TeacherCoursesPage,
});

// Teacher create article route
const teacherCreateArticleRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/articles/create',
  component: Editor,
});

// Teacher Course Enrollments route
const teacherCourseEnrollmentsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/enrollments',
  component: CourseEnrollmentsContainer,
});

// The course's video library: upload lectures once, reuse across many lessons.
const teacherCourseVideosRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/videos',
  component: CourseVideosPage,
});

const teacherCourseEmotionAnalyticsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/emotion-analytics',
  component: CourseEmotionAnalyticsPage,
});

// Teacher Course Instructors route
// const teacherCourseInstructorsRoute = new Route({
//   getParentRoute: () => teacherLayoutRoute,
//   path: '/courses/instructors',
//   component: CourseInstructors,
// });

// Teacher Course Instructors route
const teacherConfigureCohortsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/cohorts',
  component: ConfigureCohorts,
});

// Teacher Course Regstration requests
const teacherCourseRegistrationRequests = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/registration-requests',
  component: RegisteredUsers
})

const teacherStudentQuestionsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/student-questions',
  component: StudentQuestionReview,
})

const teacherReflectionsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/reflections',
  component: ReflectionReview,
})



// Teacher Course Flags route
const teacherCourseFlagsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/flags',
  component: FlaggedList,
});

// Teacher Course Anomalies route
const teacherCourseAnomaliesRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/anomalies',
  component: AnomaliesList,
});

// Teacher Course Invites route
const teacherCourseInviteRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/invite',
  component: InvitePage,
});


const teacherAddCourseRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/courses/create',
  component: AddCoursePage,
});

//Teacher feedback form route 
const teacherFeedBackEditorRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: 'editor/feedback',
  component: FeedbackFormEditor
})

// Teacher Announcements route
const teacherAnnouncementsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/announcements',
  component: TeacherAnnouncements,
})

// Teacher generate section route
const teacherGenerateSectionRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/jobs/create',
  component: GenerateSectionPage,
});

// Teacher AI Section route
const teacherAISectionRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/ai-section',
  component: AISectionPage,
});

// Teacher AI Section route
const teacherAIWorkflowSectionRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/ai-workflow',
  component: AiWorkflow,
});

// The support assistant's escalation queue. Server-side scoping decides what
// this shows: every course for an admin, only their own for an instructor.
const teacherSupportRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/support',
  component: SupportDashboard,
})

const teacherAuditRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/audit',
  component: AuditPage,
})

const teacherHpSystemVersionsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system',
  component: HpSystemVersions,
})

const teacherHpSystemCohortsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohorts',
  component: HpSystemCohorts,
})

const teacherHpSystemDashboardRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohort/$cohortId/activities',
  component: HpSystemDashboard,
})

const teacherCreateHpActivityRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohort/$cohortId/activities/create',
  component: CreateHpActivityPage,
})

const teacherStudentLedgerRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohort/$cohortId/student/$studentId/ledger',
  component: StudentLedgerPage,
})

const teacherStudentSubmissionsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohort/$cohortId/student/$studentId/submissions',
  component: StudentSubmissionsPage,
})

const teacherSubmissionDetailsRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/hp-system/$courseVersionId/cohort/$cohortId/student/$studentId/submission/$submissionId',
  component: SubmissionDetailsPage,
})

// Student dashboard route
const studentDashboardRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/',
  component: StudentDashboard,
});

// Student courses route
const studentCoursesRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/courses',
  component: StudentCourses,
});

// Student learning analytics route
const studentAnalyticsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/analytics',
  component: LearningAnalytics,
});

// Student notifications route
const studentNotificationsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/notifications',
  component: NotificationsPage,
});

// student issues routes 

const studentIssuesRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/issues',
  component: CourseIssueReports,
})

// Student leaderboard route
const studentLeaderboardRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/leaderboard',
  component: Leaderboard,
});

// Student profile route
const studentProfileRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/profile',
  component: StudentProfile,
});

// Student announcements route
const studentAnnouncementsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/announcements',
  component: StudentAnnouncements,
});

// Student "my MCQ submissions" route
const studentMySubmissionsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/submissions',
  component: StudentMySubmissions,
});

// Every learner HP page sits behind the per-course opt-in, so each one is
// wrapped rather than relying on the sidebar to keep learners away.
const guardStudentHp = (Page: React.ComponentType<any>) => () => (
  <StudentHpGuard>
    <Page />
  </StudentHpGuard>
);

// Student cohorts route
const studentHpSystemCohortsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/hp-system/cohorts',
  component: guardStudentHp(StudentCohorts),
});

// Student activities route
const studentHpSystemActivitiesRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/hp-system/$courseVersionId/$cohortId/activities',
  component: guardStudentHp(StudentActivities),
});

const studentHpSystemSubmissionsRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/hp-system/$courseVersionId/$cohortId/submissions',
  component: guardStudentHp(StudentSubmissions),
});

const studentHpSystemLedgerRoute = new Route({
  getParentRoute: () => studentLayoutRoute,
  path: '/hp-system/ledger',
  component: guardStudentHp(StudentMyLedgerPage),
});

const studentHpSystemActivitiesDetailRoute = new Route({
  getParentRoute: () =>studentLayoutRoute,
  path: '/hp-system/$courseVersionId/$cohortId/activities/$activityId',
  component: guardStudentHp(StudentActivityDetail),
});
// export const studentCourseInviteRegistration = new Route({
//   getParentRoute: () => studentLayoutRoute,
//   path: "/course-registration/$versionId",
//   component: CourseRegistration,
// })

export const studentCourseInviteRegistration = new Route({
  getParentRoute: () => rootRoute, // 👈 IMPORTANT: NOT studentLayoutRoute
  // path: "/student/course-registration/$versionId",
  path: "/student/course-registration/$versionId/{-$cohort}",
  component: CourseRegistration,
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();

    // ❌ Not logged in → go to student login
    if (!isAuthenticated) {
      throw redirect({
        to: '/student/login',
        search: {
          redirect: window.location.pathname + window.location.search,
        },
      });
    }

    // ❌ Logged in but not a student
    if (user?.role !== 'student') {
      throw redirect({ to: '/auth' });
    }
  },
});


const coursePageRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/student/learn',
  component: () => (
    <StudentRouteGuard>
      <CoursePage />
    </StudentRouteGuard>
  ),
  beforeLoad: () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    if (!isAuthenticated) {
      throw redirect({ to: '/auth' });
    }

    // Ensure user is a student
    if (user?.role !== 'student') {
      throw redirect({ to: '/auth' });
    }

    // Ensure courseId and versionId are in zustand store
    const { currentCourse } = useCourseStore.getState();
    if (!currentCourse || !currentCourse.courseId || !currentCourse.versionId) {
      throw redirect({ to: '/student/courses' });
    }
  },
});

// Create a catch-all not found route
const notFoundRoute = new NotFoundRoute({
  getParentRoute: () => rootRoute,
  component: NotFoundComponent,
});

// Remove TestAISectionModalPage and use AISectionPage for the test route
const testAISectionModalRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/test-ai-section-modal',
  component: AISectionPage,
});
// export const loginRoute = new Route({
//   getParentRoute: () => rootRoute,
//   path: '/login',
//   component: LoginPage,
// })

//student login route
export const studentLoginRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/student/login',
  component: StudentLogin
})

//teacher login route
export const teacherLoginRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/teacher/login',
  component: TeacherLogin
})

//select role route
export const selectRoleRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/select-role',
  component: SelectRolePage
})

// Sharing a video that is not in a course — no course picker, so it belongs
// beside the course builder rather than inside a course.
const teacherShareVideoRoute = new Route({
  getParentRoute: () => teacherLayoutRoute,
  path: '/share-video',
  component: ShareVideoPage
})

// Share link landing — public on purpose. The token in the URL is the
// credential, and the whole point is that a recipient never has to sign in.
export const shareLinkRoute = new Route({
  getParentRoute: () => rootRoute,
  path: '/share/$token',
  component: ShareLinkLanding
})

// Create the router with the route tree
const routeTree = rootRoute.addChildren([
  indexRoute,
  authRoute,
  shareLinkRoute,
  //   loginRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  // loginRoute,
  selectRoleRoute,
  studentLoginRoute,
  teacherLoginRoute,
  teacherLayoutRoute.addChildren([
    // teacherDashboardRoute,
    teacherCreateArticleRoute,
    teacherCoursesPageRoute,
    teacherViewCourseRoute, teacherCourseFlagsRoute,
    teacherProfileRoute,
    teacherCourseEnrollmentsRoute,
    teacherCourseVideosRoute,
    teacherCourseEmotionAnalyticsRoute,
    teacherAudioManagerRoute,
    teacherAddCourseRoute,
    teacherCourseInviteRoute,
    teacherGenerateSectionRoute,
    teacherAISectionRoute,
    teacherAIWorkflowSectionRoute,
    testAISectionModalRoute,
    teacherCourseAnomaliesRoute,
    // teacherCourseInstructorsRoute,
    teacherCourseRegistrationRequests,
    teacherStudentQuestionsRoute,
    teacherReflectionsRoute,
    teacherFeedBackEditorRoute,
    teacherAnnouncementsRoute,
    teacherAuditRoute,
    teacherSupportRoute,
    teacherConfigureCohortsRoute,
      teacherEjectionPoliciesRoute, 
    teacherHpSystemVersionsRoute,
    teacherHpSystemCohortsRoute,
    teacherHpSystemDashboardRoute,
    teacherCreateHpActivityRoute,
    teacherStudentLedgerRoute,
    teacherStudentSubmissionsRoute,
    teacherSubmissionDetailsRoute,
    teacherNotificationsRoute,
    teacherShareVideoRoute,
  ]),
  studentLayoutRoute.addChildren([
    studentDashboardRoute,
    studentCoursesRoute,
    studentAnalyticsRoute,
    studentProfileRoute,
    studentCourseInviteRegistration,
    studentIssuesRoute,
    studentLeaderboardRoute,
    studentAnnouncementsRoute,
    studentMySubmissionsRoute,
    studentHpSystemCohortsRoute,
    studentHpSystemActivitiesRoute,
    studentHpSystemActivitiesDetailRoute,
    studentHpSystemSubmissionsRoute,
    studentHpSystemLedgerRoute,
    studentNotificationsRoute,
  ]),
  coursePageRoute,
]);

// For server-side rendering compatibility
const memoryHistory = typeof window !== 'undefined' ? undefined : createMemoryHistory();

// Create router instance with additional options
export const router = new Router({
  routeTree,
  defaultPreload: false,
  // Use memory history for SSR
  history: memoryHistory,
  // Global not found component
  defaultNotFoundComponent: NotFoundComponent,
  notFoundRoute,
});

// Add a navigation guard for redirecting based on roles
export const useRedirectBasedOnRole = () => {
  const { user, isAuthenticated } = useAuthStore();
  const navigate = useNavigate();

  useEffect(() => {
    if (isAuthenticated && user?.role) {
      const path = window.location.pathname;

      // If the user is at root or auth page and already authenticated, redirect to their role's dashboard
      if (path === '/' || path === '/auth') {
        navigate({ to: `/${user.role.toLowerCase()}` });
      }

      // If user is trying to access a different role's route, redirect to their proper route
      else if (
        (path.startsWith('/teacher') && user.role !== 'teacher') ||
        (path.startsWith('/student') && user.role !== 'student')
      ) {
        navigate({ to: `/${user.role.toLowerCase()}` });
      }
    }
  }, [isAuthenticated, user, navigate]);
};

// Export the types
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

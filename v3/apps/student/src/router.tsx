import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Navigate,
  Outlet,
  redirect,
} from '@tanstack/react-router';

import { AdminShell, StudioEditorShell } from '@/features/admin/admin-shell';
import { CourseDetailPage, parseCourseTab, type CourseTab } from '@/features/admin/course-detail-page';
import { parsePeopleSort, type SortOrder } from '@/features/admin/people-sort';
import type { PeopleSortBy } from '@/features/admin/queries';
import { CoursesPage as StudioCoursesPage } from '@/features/admin/courses-page';
import { LessonEditorPage } from '@/features/admin/editor/lesson-editor-page';
import type { LessonType } from '@/features/admin/editor/lesson-api';
import { StudioHomePage } from '@/features/admin/home-page';
import { UsersPage } from '@/features/admin/users-page';
import { AppShell } from '@/features/app-shell/app-shell';
import { authReady } from '@/features/auth/auth-provider';
import { ForgotPasswordPage } from '@/features/auth/forgot-password-page';
import { LoginPage } from '@/features/auth/login-page';
import { SignupPage } from '@/features/auth/signup-page';
import { CoursePage } from '@/features/courses/course-page';
import { CoursesPage } from '@/features/courses/courses-page';
import { ExplorePage } from '@/features/explore/explore-page';
import { HomePage } from '@/features/home/home-page';
import { LessonPage, ProctoringSession } from '@/features/learn/lesson-page';
import { forcedTrack, parseTrack, readTrack } from '@/features/learn/tracks';
import { useCourseVersion } from '@/features/courses/queries';
import { courseModeOf } from '@/features/study-mode/study-mode';
import { LandingPage } from '@/features/landing/landing-page';
import { OnboardingPage } from '@/features/onboarding/onboarding-page';
import { needsOnboarding } from '@/features/onboarding/onboarding-state';
import { ProfilePage } from '@/features/profile/profile-page';
import { CheckDevicePage } from '@/features/learn/proctoring/check-device-page';
import { RegistrationPage } from '@/features/registration/registration-page';

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: NotFound,
});

const landingRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: LandingPage });

/** `?redirect=` — where to go after sign-in / sign-up / onboarding. Same-origin paths only. */
type RedirectSearch = { redirect?: string };
const validateRedirect = (search: Record<string, unknown>): RedirectSearch => ({
  redirect:
    typeof search.redirect === 'string' && search.redirect.startsWith('/') && !search.redirect.startsWith('//')
      ? search.redirect
      : undefined,
});

/** Auth pages are for signed-out visitors; signed-in users go straight to the app. */
async function redirectIfSignedIn() {
  if (await authReady()) throw redirect({ to: '/home' });
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: validateRedirect,
  beforeLoad: redirectIfSignedIn,
  component: function LoginRoute() {
    const { redirect: to } = loginRoute.useSearch();
    return <LoginPage redirect={to} />;
  },
});

const signupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signup',
  validateSearch: validateRedirect,
  beforeLoad: redirectIfSignedIn,
  component: function SignupRoute() {
    const { redirect: to } = signupRoute.useSearch();
    return <SignupPage redirect={to} />;
  },
});
const forgotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  beforeLoad: redirectIfSignedIn,
  component: ForgotPasswordPage,
});

async function requireUser(location: { href: string }) {
  const user = await authReady();
  if (!user) throw redirect({ to: '/login', search: { redirect: location.href } });
  return user;
}

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding',
  validateSearch: (search: Record<string, unknown>): { redirect?: string; step?: 'media' } => ({
    ...validateRedirect(search),
    step: search.step === 'media' ? 'media' : undefined,
  }),
  beforeLoad: ({ location }) => requireUser(location),
  component: function OnboardingRoute() {
    const { redirect: to, step } = onboardingRoute.useSearch();
    return <OnboardingPage redirect={to} mediaOnly={step === 'media'} />;
  },
});

async function requireOnboardedUser(location: { href: string; pathname: string }) {
  const user = await requireUser(location);
  if (needsOnboarding(user)) {
    throw redirect({ to: '/onboarding', search: { redirect: location.pathname === '/home' ? undefined : location.href } });
  }
}

/** Signed-in area. Onboarding comes first only on an account's first sign-in. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: ({ location }) => requireOnboardedUser(location),
  component: AppShell,
});

/** Full-screen lesson player (outside the app shell, like Uxcel's lesson view). */
const learnRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId',
  validateSearch: (search: Record<string, unknown>): { track?: 'blue' | 'green' } => ({ track: parseTrack(search.track) }),
  beforeLoad: ({ location }) => requireOnboardedUser(location),
  component: function LearnRoute() {
    const params = learnRoute.useParams();
    const search = learnRoute.useSearch();
    // A strict-only or study-only course opens in its one mode, whatever the
    // link or the saved choice says; wait for it so the other mode never starts.
    const version = useCourseVersion(params.versionId);
    const forced = version.isSuccess ? forcedTrack(courseModeOf(version.data)) : undefined;
    if (version.isPending) return null;
    if (forced && search.track && search.track !== forced)
      return <Navigate to="/learn/$courseId/$versionId/$moduleId/$sectionId/$itemId" params={params} search={{ track: forced }} replace />;
    const track = forced ?? search.track ?? readTrack(params.versionId);
    // The lesson remounts for each item; the session around it doesn't.
    return (
      <ProctoringSession
        key={`${params.courseId}:${params.versionId}:${track}`}
        courseId={params.courseId}
        versionId={params.versionId}
      >
        <LessonPage key={`${params.itemId}:${track}`} {...params} track={track} />
      </ProctoringSession>
    );
  },
});

const homeRoute = createRoute({ getParentRoute: () => appRoute, path: '/home', component: HomePage });
const coursesRoute = createRoute({ getParentRoute: () => appRoute, path: '/courses', component: CoursesPage });
const exploreRoute = createRoute({ getParentRoute: () => appRoute, path: '/explore', component: ExplorePage });
const courseRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/courses/$courseId/$versionId',
  component: function CourseRoute() {
    const { courseId, versionId } = courseRoute.useParams();
    return <CoursePage key={versionId} courseId={courseId} versionId={versionId} />;
  },
});
const profileRoute = createRoute({ getParentRoute: () => appRoute, path: '/profile', component: ProfilePage });
const checkDeviceRoute = createRoute({ getParentRoute: () => appRoute, path: '/check-device', component: CheckDevicePage });

/**
 * Studio (teacher/admin) gets its own shell, nav and theme. AdminShell does the
 * role check (it needs the user's Mongo profile, not just Firebase auth), so a
 * signed-in non-admin sees an "Admins only" message, not a redirect loop.
 */
const adminLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'admin',
  beforeLoad: ({ location }) => requireOnboardedUser(location),
  component: AdminShell,
});
const adminIndexRoute = createRoute({ getParentRoute: () => adminLayoutRoute, path: '/admin', component: StudioHomePage });
const adminCoursesRoute = createRoute({ getParentRoute: () => adminLayoutRoute, path: '/admin/courses', component: StudioCoursesPage });
const adminUsersRoute = createRoute({ getParentRoute: () => adminLayoutRoute, path: '/admin/users', component: UsersPage });
const adminCourseRoute = createRoute({
  getParentRoute: () => adminLayoutRoute,
  path: '/admin/courses/$courseId/$versionId',
  validateSearch: (search: Record<string, unknown>): { tab?: CourseTab; sort?: PeopleSortBy; order?: SortOrder } => {
    const sort = parsePeopleSort(search.sort, search.order);
    return { tab: parseCourseTab(search.tab), sort: sort?.by, order: sort?.order };
  },
  component: function AdminCourseRoute() {
    const { courseId, versionId } = adminCourseRoute.useParams();
    const { tab, sort, order } = adminCourseRoute.useSearch();
    return (
      <CourseDetailPage
        key={versionId}
        courseId={courseId}
        versionId={versionId}
        tab={tab}
        peopleSort={sort && order ? { by: sort, order } : undefined}
      />
    );
  },
});

/** Full-screen lesson editors: studio theme and admin check, but no sidebar. */
const studioEditorLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'studio-editor',
  beforeLoad: ({ location }) => requireOnboardedUser(location),
  component: StudioEditorShell,
});
const LESSON_TYPES: LessonType[] = ['VIDEO', 'BLOG', 'QUIZ', 'FEEDBACK'];
const lessonEditorRoute = createRoute({
  getParentRoute: () => studioEditorLayoutRoute,
  path: '/admin/courses/$courseId/$versionId/lesson',
  validateSearch: (
    search: Record<string, unknown>,
  ): { module: string; section: string; item?: string; type?: LessonType; after?: string; before?: string } => ({
    module: typeof search.module === 'string' ? search.module : '',
    section: typeof search.section === 'string' ? search.section : '',
    item: typeof search.item === 'string' && search.item ? search.item : undefined,
    type: LESSON_TYPES.includes(search.type as LessonType) ? (search.type as LessonType) : undefined,
    // A new lesson from "Add above/below": create it next to this lesson instead of at the end.
    after: typeof search.after === 'string' && search.after ? search.after : undefined,
    before: typeof search.before === 'string' && search.before ? search.before : undefined,
  }),
  component: function LessonEditorRoute() {
    const { courseId, versionId } = lessonEditorRoute.useParams();
    const { module, section, item, type, after, before } = lessonEditorRoute.useSearch();
    const position = !item && after ? { afterItemId: after } : !item && before ? { beforeItemId: before } : undefined;
    return <LessonEditorPage loc={{ courseId, versionId, moduleId: module, sectionId: section, position }} itemId={item} type={type} />;
  },
});

/** The registration link instructors share. Needs an account (every registration API does). */
const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/register/$versionId/{-$cohortId}',
  beforeLoad: ({ location }) => requireOnboardedUser(location),
  component: function RegisterRoute() {
    const { versionId, cohortId } = registerRoute.useParams();
    return <RegistrationPage key={`${versionId}:${cohortId ?? ''}`} versionId={versionId} cohortId={cohortId} />;
  },
});

/** Links already shared from the previous frontend keep working. */
const legacyRegisterRoutes = ['/student/course-registration/$versionId/{-$cohortId}', '/course-registration/$versionId/{-$cohortId}'].map((path) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: ({ params }) => {
      const { versionId, cohortId } = params as { versionId: string; cohortId?: string };
      throw redirect({ to: '/register/$versionId/{-$cohortId}', params: { versionId, cohortId }, replace: true });
    },
  }),
);

const routeTree = rootRoute.addChildren([
  landingRoute,
  loginRoute,
  signupRoute,
  forgotRoute,
  onboardingRoute,
  learnRoute,
  registerRoute,
  ...legacyRegisterRoutes,
  appRoute.addChildren([homeRoute, coursesRoute, exploreRoute, courseRoute, profileRoute, checkDeviceRoute]),
  adminLayoutRoute.addChildren([adminIndexRoute, adminCoursesRoute, adminCourseRoute, adminUsersRoute]),
  studioEditorLayoutRoute.addChildren([lessonEditorRoute]),
]);

export function createAppRouter(options: { initialPath?: string } = {}) {
  return createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
    // Tests start at a given URL without touching window.location.
    ...(options.initialPath ? { history: createMemoryHistory({ initialEntries: [options.initialPath] }) } : {}),
  });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <p className="font-aleo text-5xl">404</p>
        <p className="mt-2 text-muted-foreground">We couldn’t find that page.</p>
        <Link to="/" className="mt-6 inline-block text-sm font-medium underline underline-offset-4">
          Go to the home page
        </Link>
      </div>
    </div>
  );
}

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { api, fixtures, ok, resetSession } from '@/test/session';
import { FEEDBACK, pageOfEnrollments, SAMPLE, signInAdmin, signInTeacher, studio, studioGet } from '@/test/studio';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig<object>()),
  ...(await import('@/test/session')).firebaseAuthFns,
}));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const ENROLLMENTS = '/api/users/enrollments/courses/{courseId}/versions/{versionId}';
const COHORTS = '/api/courses/{courseId}/versions/{versionId}/cohorts';
const COHORT = `${COHORTS}/{cohortId}`;
const MOVE = '/api/courses/{courseId}/versions/{versionId}/move-to-cohort';
const ASSIGN = '/api/users/{userId}/enrollments/courses/{courseId}/versions/{versionId}/cohorts';
const INVITE = '/api/notifications/invite/courses/{courseId}/versions/{versionId}';
const VERSION = '/api/courses/versions/{versionId}';
const base = `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}`;

const A = { id: 'a'.repeat(24), name: 'section a' };
const B = { id: 'b'.repeat(24), name: 'section b' };

const [studentRow, instructorRow] = studio.enrollments.enrollments;
const person = (row: typeof studentRow | typeof instructorRow, n: number, firstName: string, extra: object) => ({
  ...row,
  id: String(n).repeat(24),
  user: { ...row.user, _id: `user${n}`, firstName, lastName: 'Test', email: `${firstName.toLowerCase()}@example.com`, roles: 'user' },
  ...extra,
});
const NOT_STARTED = { progress: 0, completedItemsCount: 0, studyProgress: { studiedItems: 0, totalItems: 4, percentStudied: 0 } };
const people = [
  person(studentRow, 1, 'Anu', { cohortId: A.id, cohortName: A.name }),
  person(studentRow, 2, 'Bala', { cohortId: B.id, cohortName: B.name }),
  person(studentRow, 3, 'Chitra', NOT_STARTED),
  person(studentRow, 4, 'Deepa', NOT_STARTED),
  person(studentRow, 8, 'Esha', {}), // 40% done, like the fixture
  person(instructorRow, 5, 'Ravi', { assignedCohortIds: [A.id] }),
  person(instructorRow, 6, 'Sita', {}),
  { ...instructorRow, id: '7'.repeat(24) }, // the admin account, teaching here too
];

type Opts = { params?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown };
let cohorts: { id: string; name: string; isActive: boolean }[];

/** The backend's cohort filter: it narrows students and leaves staff alone. */
const get = async (path: string, opts?: Opts) => {
  const query = opts?.params?.query ?? {};
  if (path === ENROLLMENTS)
    return ok(
      pageOfEnrollments(
        people.filter((p) => !query.cohort || p.role !== 'STUDENT' || p.cohortId === query.cohort),
        query,
      ),
    );
  if (path === VERSION)
    return ok({ ...fixtures.courseVersion, cohortDetails: cohorts.map(({ id, name }) => ({ id, name })) });
  if (path === COHORTS) return ok(cohorts.length ? { version: 'v1', cohorts } : { version: 'v1' });
  return studioGet(path, opts as never);
};

beforeEach(() => {
  resetSession();
  signInAdmin();
  cohorts = [
    { ...B, isActive: false },
    { ...A, isActive: true },
  ];
  api.GET.mockImplementation(get);
  for (const method of [api.POST, api.PATCH, api.DELETE]) method.mockImplementation(async () => ok({ message: 'ok' }));
});

/** The person's table row (the signed-in admin's email is also in the sidebar). */
const row = async (email: string) =>
  (await screen.findAllByText(email)).map((el) => el.closest('tr')).find(Boolean) as HTMLElement;
const call = (method: { mock: { calls: unknown[][] } }, path: string) =>
  method.mock.calls.filter(([p]) => p === path).at(-1)?.[1] as Opts | undefined;

describe('inviting to a course with cohorts', () => {
  it('asks for a cohort before inviting students, and sends it', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    await user.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Emails'), 'one@example.com two@example.com ');
    await user.click(within(dialog).getByRole('button', { name: 'Send 2 invites' }));
    expect(await within(dialog).findByText('Choose a cohort.')).toBeInTheDocument();
    expect(call(api.POST, INVITE)).toBeUndefined();

    await user.selectOptions(within(dialog).getByLabelText('Cohort'), 'section b');
    await user.click(within(dialog).getByRole('button', { name: 'Send 2 invites' }));
    await waitFor(() =>
      expect(call(api.POST, INVITE)?.body).toEqual({
        inviteData: [
          { email: 'one@example.com', role: 'STUDENT' },
          { email: 'two@example.com', role: 'STUDENT' },
        ],
        cohortId: B.id,
      }),
    );
  });

  it('lets an admin invite an instructor to every cohort', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    await user.click(await screen.findByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: 'Instructor' }));
    expect(within(dialog).getByLabelText('Cohort')).toHaveDisplayValue('All cohorts');
    await user.type(within(dialog).getByLabelText('Emails'), 'prof@example.com ');
    await user.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    await waitFor(() =>
      expect(call(api.POST, INVITE)?.body).toEqual({ inviteData: [{ email: 'prof@example.com', role: 'INSTRUCTOR' }] }),
    );
  });

  it('shows nothing about cohorts, and invites as before, when the course has none', async () => {
    cohorts = [];
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    await row('anu@example.com');
    expect(screen.queryByLabelText('Show cohort')).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Cohort' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Cohort')).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Emails'), 'one@example.com ');
    await user.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    await waitFor(() =>
      expect(call(api.POST, INVITE)?.body).toEqual({ inviteData: [{ email: 'one@example.com', role: 'STUDENT' }] }),
    );
  });
});

describe('People by cohort', () => {
  it('shows each person’s cohort and filters students through the backend', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    expect(within(await row('anu@example.com')).getByText('section a')).toBeInTheDocument();
    expect(within(await row('chitra@example.com')).getByText('No cohort')).toBeInTheDocument();
    expect(within(await row('ravi@example.com')).getByText('section a')).toBeInTheDocument();
    expect(within(await row('sita@example.com')).getByText('All cohorts')).toBeInTheDocument();

    const filter = screen.getByLabelText('Show cohort');
    expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toEqual(['All cohorts', 'section a', 'section b']);
    await user.selectOptions(filter, 'section b');
    await waitFor(() => expect(screen.queryByText('anu@example.com')).not.toBeInTheDocument());
    expect(await row('bala@example.com')).toBeInTheDocument();
    expect(screen.queryByText('ravi@example.com')).not.toBeInTheDocument();
    expect(await screen.findByText('1 student in this cohort')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Students/ })).toHaveAttribute('aria-selected', 'true');

    // Looking at instructors clears the filter, since it only applies to students.
    await user.click(screen.getByRole('tab', { name: /Instructors/ }));
    expect(await row('ravi@example.com')).toBeInTheDocument();
    expect(filter).toHaveDisplayValue('All cohorts');
  });

  it('adds only students who have no cohort and haven’t started', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    // For anyone else, the progress they already have would stop counting.
    expect(within(await row('anu@example.com')).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(within(await row('ravi@example.com')).queryByRole('checkbox')).not.toBeInTheDocument();

    expect(within(await row('esha@example.com')).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText(/who have already started can’t be added/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Select all students on this page/ }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add to cohort' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add 2 students to a cohort' });
    expect(within(dialog).getByRole('button', { name: 'Add to cohort' })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText('Cohort'), 'section a');
    await user.click(within(dialog).getByRole('button', { name: 'Add to cohort' }));
    await waitFor(() =>
      expect(call(api.POST, MOVE)?.body).toEqual({ enrollmentIds: ['3'.repeat(24), '4'.repeat(24)], targetCohortId: A.id }),
    );
    await waitFor(() => expect(screen.queryByText('2 selected')).not.toBeInTheDocument());
  });

  it('assigns cohorts to instructors, but not to admins', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=people`);
    await user.click(await screen.findByRole('button', { name: 'Change cohorts for Ravi' }));
    expect(within(await row('instructor@vibe.local')).queryByRole('button', { hidden: true })).not.toBeInTheDocument();
    const dialog = await screen.findByRole('dialog', { name: 'Cohorts for Ravi Test' });
    expect(within(dialog).getByRole('checkbox', { name: 'section a' })).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: 'section b' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(call(api.PATCH, ASSIGN)?.body).toEqual({ cohortIds: [A.id, B.id] }));
    expect(call(api.PATCH, ASSIGN)?.params?.path?.userId).toBe('user5');
  });
});

describe('the Cohorts tab', () => {
  it('creates a cohort, in small letters, and refuses a name that is taken', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=cohorts`);
    await user.click(await screen.findByRole('button', { name: 'New cohort' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), ' Section A ');
    await user.click(within(dialog).getByRole('button', { name: 'Create cohort' }));
    expect(await within(dialog).findByText('There is already a cohort with this name.')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Section C');
    await user.click(within(dialog).getByRole('button', { name: 'Create cohort' }));
    await waitFor(() => expect(call(api.POST, COHORTS)?.body).toEqual({ newCohortName: 'section c' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('renames a cohort and opens it for registration', async () => {
    const user = userEvent.setup();
    renderApp(`${base}?tab=cohorts`);
    const open = await screen.findByRole('switch', { name: 'section b open for registration' });
    expect(open).not.toBeChecked();
    await user.click(open);
    await waitFor(() => expect(call(api.PATCH, COHORT)?.body).toEqual({ isActive: true }));

    await user.click(screen.getByRole('button', { name: 'Rename section a' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'section z');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(call(api.PATCH, COHORT)?.body).toEqual({ newCohortName: 'section z' }));
    expect(call(api.PATCH, COHORT)?.params?.path?.cohortId).toBe(A.id);
  });

  it('asks again before a delete that cancels waiting invites', async () => {
    api.DELETE.mockImplementation(async (_path: string, opts?: Opts) =>
      ok(opts?.params?.query?.confirmCancelInvites ? { message: 'deleted' } : { requiresConfirmation: true, pendingInviteCount: 2 }),
    );
    const user = userEvent.setup();
    renderApp(`${base}?tab=cohorts`);
    await user.click(await screen.findByRole('button', { name: 'Delete section a' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByText('Cancel 2 invites too?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete and cancel invites' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(call(api.DELETE, COHORT)?.params?.query).toEqual({ confirmCancelInvites: true });
  });

  it('opens People on a cohort’s students', async () => {
    const user = userEvent.setup();
    const { router } = renderApp(`${base}?tab=cohorts`);
    const line = (await screen.findByText('section b')).closest('tr') as HTMLElement;
    await user.click(within(line).getByRole('button', { name: 'See students' }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: 'people' }));
    expect(await screen.findByLabelText('Show cohort')).toHaveDisplayValue('section b');
    expect(await row('bala@example.com')).toBeInTheDocument();
    expect(screen.queryByText('anu@example.com')).not.toBeInTheDocument();
  });

  it('offers to make the first one', async () => {
    cohorts = [];
    renderApp(`${base}?tab=cohorts`);
    expect(await screen.findByText('No cohorts yet')).toBeInTheDocument();
  });
});

describe('an instructor who isn’t an admin', () => {
  function signInAsInstructor() {
    signInTeacher();
    const asTeacher = api.GET.getMockImplementation() as typeof get;
    api.GET.mockImplementation(async (path: string, opts?: Opts) =>
      [ENROLLMENTS, VERSION, COHORTS].includes(path) ? get(path, opts) : asTeacher(path, opts),
    );
  }

  it('can’t assign colleagues to cohorts, and must pick one when inviting', async () => {
    signInAsInstructor();
    const user = userEvent.setup();
    renderApp(`/admin/courses/${FEEDBACK.courseId}/${FEEDBACK.versionId}?tab=people`);
    await row('ravi@example.com');
    expect(await screen.findByRole('checkbox', { name: 'Select Chitra Test' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Cohorts' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change cohorts/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Invite' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('tab', { name: 'Instructor' }));
    expect(within(dialog).getByLabelText('Cohort')).toHaveDisplayValue('Choose a cohort');
  });

  it('creates a cohort from the Cohorts tab', async () => {
    signInAsInstructor();
    const user = userEvent.setup();
    renderApp(`/admin/courses/${FEEDBACK.courseId}/${FEEDBACK.versionId}?tab=cohorts`);
    await user.click(await screen.findByRole('button', { name: 'New cohort' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Section C');
    await user.click(within(dialog).getByRole('button', { name: 'Create cohort' }));
    await waitFor(() => expect(call(api.POST, COHORTS)?.body).toEqual({ newCohortName: 'section c' }));
  });
});

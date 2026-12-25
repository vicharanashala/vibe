import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderApp } from '@/test/render-app';
import { api, ok, resetSession } from '@/test/session';
import { SAMPLE, signInAdmin, signInTeacher, studio } from '@/test/studio';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({
  ...(await orig<object>()),
  ...(await import('@/test/session')).firebaseAuthFns,
}));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const RESET = '/api/users/{userId}/enrollments/courses/{courseId}/versions/{versionId}/reset-face';
const people = `/admin/courses/${SAMPLE.courseId}/${SAMPLE.versionId}?tab=people`;
const student = studio.enrollments.enrollments.find((e) => e.role === 'STUDENT')!;

beforeEach(() => resetSession());

describe('Reset face photo', () => {
  it('lets an admin reset a student, after confirming', async () => {
    signInAdmin();
    api.POST.mockResolvedValue(ok({ message: 'done' }));
    const user = userEvent.setup();
    renderApp(people);

    await screen.findByText(student.user.email);
    const row = screen.getByText(student.user.email).closest('tr')!;
    await user.click(await within(row).findByRole('button', { name: /Reset face photo/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(api.POST).not.toHaveBeenCalledWith(RESET, expect.anything());

    await user.click(within(dialog).getByRole('button', { name: 'Reset photo' }));
    await waitFor(() =>
      expect(api.POST).toHaveBeenCalledWith(RESET, {
        params: { path: { userId: student.user._id, courseId: SAMPLE.courseId, versionId: SAMPLE.versionId } },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('offers it for students only', async () => {
    signInAdmin();
    renderApp(people);
    await screen.findByText(student.user.email);
    const students = studio.enrollments.enrollments.filter((e) => e.role === 'STUDENT');
    expect(await screen.findAllByRole('button', { name: /Reset face photo/ })).toHaveLength(students.length);
    expect(students.length).toBeLessThan(studio.enrollments.enrollments.length);
  });

  it('is there for a teacher of the course too', async () => {
    signInTeacher();
    renderApp(people);
    const row = (await screen.findByText(student.user.email)).closest('tr')!;
    expect(within(row).getByRole('button', { name: /Reset face photo/ })).toBeInTheDocument();
  });
});

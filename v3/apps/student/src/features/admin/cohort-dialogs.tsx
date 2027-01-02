import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';

import { useAddToCohort, useAssignCohorts, type CohortOption } from './cohort-api';
import type { CourseEnrollment } from './queries';
import { ErrorText } from './studio-ui';

/** A dropdown of cohorts. `emptyLabel` is the choice for "none picked" (or "all"). */
export function CohortSelect({
  id,
  value,
  onChange,
  cohorts,
  emptyLabel,
  ...props
}: {
  id?: string;
  value: string;
  onChange: (cohortId: string) => void;
  cohorts: CohortOption[];
  emptyLabel: string;
  className?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
}) {
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} {...props}>
      <NativeSelectOption value="">{emptyLabel}</NativeSelectOption>
      {cohorts.map((c) => (
        <NativeSelectOption key={c.id} value={c.id}>
          {c.name}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

const students = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`;

/** Puts the ticked students (who have no cohort) into one. */
export function AddToCohortDialog({
  courseId,
  versionId,
  enrollmentIds,
  cohorts,
  onClose,
  onAdded,
}: {
  courseId: string;
  versionId: string;
  enrollmentIds: string[];
  cohorts: CohortOption[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const add = useAddToCohort(courseId, versionId);
  const [cohortId, setCohortId] = useState(cohorts.length === 1 ? cohorts[0].id : '');

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!cohortId) return;
    add.mutate(
      { enrollmentIds, cohortId },
      {
        onSuccess: () => {
          toast.success(`Added ${students(enrollmentIds.length)} to ${cohorts.find((c) => c.id === cohortId)?.name}.`);
          onAdded();
        },
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Add {students(enrollmentIds.length)} to a cohort</DialogTitle>
            <DialogDescription>
              They can’t be moved to another cohort afterwards, so check the choice.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="add-to-cohort">Cohort</FieldLabel>
            <CohortSelect
              id="add-to-cohort"
              value={cohortId}
              onChange={setCohortId}
              cohorts={cohorts}
              emptyLabel="Choose a cohort"
            />
          </Field>
          {add.isError && <ErrorText error={add.error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!cohortId || add.isPending}>
              {add.isPending && <Spinner className="size-4" />}
              Add to cohort
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Chooses which cohorts an instructor sees. */
export function AssignCohortsDialog({
  courseId,
  versionId,
  instructor,
  cohorts,
  onClose,
}: {
  courseId: string;
  versionId: string;
  instructor: CourseEnrollment;
  cohorts: CohortOption[];
  onClose: () => void;
}) {
  const assign = useAssignCohorts(courseId, versionId);
  // Leave out cohorts that were deleted since; the backend refuses unknown ones.
  const [picked, setPicked] = useState(() =>
    cohorts.filter((c) => instructor.assignedCohortIds?.includes(c.id)).map((c) => c.id),
  );
  const name = `${instructor.user.firstName} ${instructor.user.lastName ?? ''}`.trim();

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    assign.mutate(
      { userId: instructor.user._id, cohortIds: picked },
      {
        onSuccess: () => {
          toast.success(
            picked.length === 0
              ? `${name} now sees every student.`
              : `${name} now sees ${picked.length} ${picked.length === 1 ? 'cohort' : 'cohorts'}.`,
          );
          onClose();
        },
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="grid min-w-0 gap-5">
          <DialogHeader>
            <DialogTitle>Cohorts for {name}</DialogTitle>
            <DialogDescription>They see only the students in the cohorts you tick.</DialogDescription>
          </DialogHeader>
          <Field>
            <div role="group" aria-label="Cohorts" className="max-h-72 overflow-y-auto rounded-lg border border-border p-1">
              {cohorts.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-sm hover:bg-secondary/60"
                >
                  <Checkbox
                    checked={picked.includes(c.id)}
                    onCheckedChange={(on) =>
                      setPicked((prev) => (on ? [...prev, c.id] : prev.filter((id) => id !== c.id)))
                    }
                  />
                  <span className="min-w-0 break-words">{c.name}</span>
                </label>
              ))}
            </div>
            <FieldDescription aria-live="polite">
              {picked.length === 0
                ? 'Nothing ticked: they see every student in the course.'
                : `${picked.length} of ${cohorts.length} ticked.`}
            </FieldDescription>
          </Field>
          {assign.isError && <ErrorText error={assign.error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={assign.isPending}>
              {assign.isPending && <Spinner className="size-4" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { LayersIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

import {
  COHORT_NAME_MAX,
  useCohortRights,
  useCohorts,
  useCreateCohort,
  useDeleteCohort,
  useUpdateCohort,
  type Cohort,
} from './cohort-api';
import { ErrorText, errorMessage, SectionHeading } from './studio-ui';

/** Create, rename, open/close and delete the course's cohorts (classes or sections). */
export function CourseCohorts({
  courseId,
  versionId,
  onSeeStudents,
}: {
  courseId: string;
  versionId: string;
  onSeeStudents: (cohortId: string) => void;
}) {
  const { canEditCohorts } = useCohortRights(versionId);
  const cohorts = useCohorts(courseId, versionId, canEditCohorts);
  const update = useUpdateCohort(courseId, versionId);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Cohort | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Cohort | null>(null);

  if (!canEditCohorts)
    return <p className="text-sm text-muted-foreground">Only admins, course managers and instructors can manage cohorts.</p>;

  const all = cohorts.data ?? [];
  const shown = all.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div>
      <SectionHeading
        action={
          all.length > 0 && (
            <Button onClick={() => setEditing('new')}>
              <PlusIcon aria-hidden /> New cohort
            </Button>
          )
        }
      >
        Cohorts
      </SectionHeading>
      <p className="-mt-1 mb-4 max-w-2xl text-sm text-muted-foreground">
        A cohort is one class or section of this course. Add students and instructors to it from the People tab.
      </p>

      {cohorts.isPending && <Skeleton className="h-48 rounded-2xl" />}
      {cohorts.isError && <ErrorText error={cohorts.error} />}
      {cohorts.data && all.length === 0 && (
        <Empty className="rounded-2xl border border-dashed border-border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon />
            </EmptyMedia>
            <EmptyTitle>No cohorts yet</EmptyTitle>
            <EmptyDescription>
              Make one for each class. After that, every new student has to be in a cohort.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setEditing('new')}>New cohort</Button>
          </EmptyContent>
        </Empty>
      )}
      {all.length > 8 && (
        <InputGroup className="mb-3 bg-card sm:w-72">
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search cohorts"
            placeholder="Search cohorts…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
      )}
      {all.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="pl-4">Name</TableHead>
                <TableHead>Open for registration</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="pl-4 font-medium break-words whitespace-normal">{c.name}</TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`${c.name} open for registration`}
                      checked={c.isActive}
                      disabled={update.isPending && update.variables?.cohortId === c.id}
                      onCheckedChange={(isActive) =>
                        update.mutate(
                          { cohortId: c.id, isActive },
                          { onError: (error) => toast.error(errorMessage(error)) },
                        )
                      }
                    />
                  </TableCell>
                  <TableCell className="pr-4">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => onSeeStudents(c.id)}>
                        See students
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Rename ${c.name}`} onClick={() => setEditing(c)}>
                        <PencilIcon aria-hidden />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Delete ${c.name}`} onClick={() => setDeleting(c)}>
                        <Trash2Icon aria-hidden />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="py-8 text-center text-muted-foreground">
                    No cohort matches.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {editing && (
        <CohortNameDialog
          courseId={courseId}
          versionId={versionId}
          cohort={editing === 'new' ? null : editing}
          existing={all}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteCohortDialog
          courseId={courseId}
          versionId={versionId}
          cohort={deleting}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** Names a new cohort, or renames one. */
function CohortNameDialog({
  courseId,
  versionId,
  cohort,
  existing,
  onClose,
}: {
  courseId: string;
  versionId: string;
  cohort: Cohort | null;
  existing: Cohort[];
  onClose: () => void;
}) {
  const create = useCreateCohort(courseId, versionId);
  const update = useUpdateCohort(courseId, versionId);
  const [name, setName] = useState(cohort?.name ?? '');
  const [error, setError] = useState('');
  const pending = create.isPending || update.isPending;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = name.trim().toLowerCase();
    if (!next) return setError('Enter a name.');
    if (next === cohort?.name) return onClose();
    if (existing.some((c) => c.id !== cohort?.id && c.name.toLowerCase() === next))
      return setError('There is already a cohort with this name.');
    const done = {
      onSuccess: () => {
        toast.success(cohort ? `Renamed to ${next}.` : `Created ${next}.`);
        onClose();
      },
      onError: (err: Error) => setError(errorMessage(err)),
    };
    if (cohort) update.mutate({ cohortId: cohort.id, name: next }, done);
    else create.mutate(next, done);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} noValidate className="grid gap-5">
          <DialogHeader>
            <DialogTitle>{cohort ? 'Rename cohort' : 'New cohort'}</DialogTitle>
            <DialogDescription>
              {cohort ? 'Its students and instructors stay in it.' : 'For example, one for each class or section.'}
            </DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="cohort-name">Name</FieldLabel>
            <Input
              id="cohort-name"
              autoFocus
              autoComplete="off"
              maxLength={COHORT_NAME_MAX}
              placeholder="e.g. ay 26-27 section a"
              value={name}
              aria-invalid={!!error || undefined}
              onChange={(e) => {
                setName(e.target.value);
                setError('');
              }}
            />
            {error ? <FieldError>{error}</FieldError> : <FieldDescription>Saved in small letters.</FieldDescription>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner className="size-4" />}
              {cohort ? 'Save' : 'Create cohort'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Confirms a delete. If invites are waiting, asks again before cancelling them. */
function DeleteCohortDialog({
  courseId,
  versionId,
  cohort,
  onClose,
}: {
  courseId: string;
  versionId: string;
  cohort: Cohort;
  onClose: () => void;
}) {
  const remove = useDeleteCohort(courseId, versionId);
  const [waiting, setWaiting] = useState(0);
  const invites = `${waiting} ${waiting === 1 ? 'invite' : 'invites'}`;

  function onDelete() {
    remove.mutate(
      { cohortId: cohort.id, cancelInvites: waiting > 0 },
      {
        onSuccess: (result) => {
          if (result.requiresConfirmation) return setWaiting(result.pendingInviteCount ?? 1);
          toast.success(`Deleted ${cohort.name}.`);
          onClose();
        },
      },
    );
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {waiting ? `Cancel ${invites} too?` : `Delete ${cohort.name}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {waiting
              ? `${invites} to ${cohort.name} ${waiting === 1 ? 'hasn’t' : 'haven’t'} been accepted yet. Deleting the cohort cancels ${waiting === 1 ? 'it' : 'them'}, and this can’t be undone.`
              : 'A cohort with students in it can’t be deleted. This can’t be undone.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError && <ErrorText error={remove.error} />}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <Button variant="destructive" disabled={remove.isPending} onClick={onDelete}>
            {remove.isPending && <Spinner className="size-4" />}
            {waiting ? 'Delete and cancel invites' : 'Delete'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

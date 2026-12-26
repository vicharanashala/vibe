import { ScanFaceIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

import { useResetFacePhoto, type CourseEnrollment } from './queries';
import { ConfirmDialog } from './studio-ui';

/**
 * Removes a student's saved reference photo, so they take a new one. For a
 * student the face check blocks because that photo is old or unclear.
 */
export function ResetFacePhoto({
  courseId,
  versionId,
  student,
}: {
  courseId: string;
  versionId: string;
  student: CourseEnrollment['user'];
}) {
  const [open, setOpen] = useState(false);
  const reset = useResetFacePhoto(courseId, versionId);
  const name = `${student.firstName} ${student.lastName ?? ''}`.trim();
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Reset face photo for ${name}`}
        title="Reset face photo"
        onClick={() => setOpen(true)}
      >
        <ScanFaceIcon aria-hidden />
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Reset ${name}’s face photo?`}
        description="Their saved photo is deleted, in all their courses. They take a new one the next time they open a lesson with the face check. If they have a lesson open now, ask them to refresh the page."
        confirmLabel="Reset photo"
        onConfirm={async () => {
          await reset.mutateAsync(student._id);
          toast.success(`${name}’s face photo was reset.`);
        }}
      />
    </>
  );
}

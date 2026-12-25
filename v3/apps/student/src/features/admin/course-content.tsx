import {
  ArrowDownIcon,
  ArrowUpIcon,
  BetweenHorizontalEndIcon,
  BetweenHorizontalStartIcon,
  BookOpenTextIcon,
  GraduationCapIcon,
  LockIcon,
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  ClipboardCheckIcon,
  FileTextIcon,
  FolderKanbanIcon,
  LayersIcon,
  MessageSquareTextIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TrashIcon,
  VideoIcon,
  type LucideIcon,
} from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useCourseVersion, useSectionItems, type CourseModule, type CourseSection } from '@/features/courses/queries';
import { resolveContentLock, type ContentLockNode } from '@/features/content-lock/content-lock';
import { resolveStudyMode, type StudyModeNode } from '@/features/study-mode/study-mode';
import { cn } from '@/lib/utils';

import { DragHandle, LINEAR_REORDER_HINT, SortableList, draggingClass, stepPosition, useSortableRow, type Position } from './arrange';
import { useCourseSettings } from '@/features/learn/queries';
import {
  useCreateModule,
  useCreateSection,
  useDeleteItem,
  useMoveItem,
  useMoveModule,
  useMoveSection,
  useDeleteModule,
  useDeleteSection,
  useSetContentLock,
  useSetStrictMode,
  useSetStudyMode,
  useUpdateModule,
  useUpdateSection,
  type StudyModeTarget,
} from './queries';
import { ClampedText, ConfirmDialog, ErrorText } from './studio-ui';

export const ITEM_TYPES: Record<string, { label: string; icon: LucideIcon; tone: string }> = {
  VIDEO: { label: 'Video', icon: VideoIcon, tone: 'bg-blush text-blush-foreground' },
  QUIZ: { label: 'Quiz', icon: ClipboardCheckIcon, tone: 'bg-secondary text-secondary-foreground' },
  BLOG: { label: 'Reading', icon: BookOpenTextIcon, tone: 'bg-muted text-foreground/80' },
  PROJECT: { label: 'Project', icon: FolderKanbanIcon, tone: 'bg-muted text-foreground/80' },
  FEEDBACK: { label: 'Feedback', icon: MessageSquareTextIcon, tone: 'bg-muted text-foreground/80' },
  REFLECTION: { label: 'Reflection', icon: SparklesIcon, tone: 'bg-muted text-foreground/80' },
  CASE_STUDY: { label: 'Case study', icon: LayersIcon, tone: 'bg-muted text-foreground/80' },
};

function itemType(type: string) {
  return ITEM_TYPES[type] ?? { label: type.toLowerCase(), icon: FileTextIcon, tone: 'bg-muted text-foreground/80' };
}

function ordered<T extends { order: string; isDeleted?: boolean }>(list: T[]) {
  return list.filter((x) => !x.isDeleted).sort((a, b) => a.order.localeCompare(b.order));
}

type Ids = { courseId: string; versionId: string };

/**
 * Which modules and sections are open. Modules start open and sections start
 * collapsed (a section loads its lessons only when opened); "Expand all" and
 * "Collapse all" set every module and section at once.
 */
type Outline = { isOpen: (id: string, byDefault: boolean) => boolean; setOpen: (id: string, open: boolean) => void };

function useOutline(): Outline & { setAll: (ids: string[], open: boolean) => void } {
  const [open, setOpenMap] = useState<Record<string, boolean>>({});
  return {
    isOpen: (id, byDefault) => open[id] ?? byDefault,
    setOpen: (id, value) => setOpenMap((prev) => ({ ...prev, [id]: value })),
    setAll: (ids, value) => setOpenMap(Object.fromEntries(ids.map((id) => [id, value]))),
  };
}

/** Uxcel-style course outline: numbered modules, their sections, and each section's lessons. */
export function CourseContent({ courseId, versionId }: Ids) {
  const version = useCourseVersion(versionId);
  // Open with no position adds at the end; with one, next to that module.
  const [moduleDialog, setModuleDialog] = useState<false | { position?: ModulePosition }>(false);
  const outline = useOutline();
  const moveModule = useMoveModule();
  // The backend reorders sections and modules only with linear progression off (unset counts as on).
  const settings = useCourseSettings(courseId, versionId);
  const lockedReason = settings.data?.settings.linearProgressionEnabled === false ? undefined : LINEAR_REORDER_HINT;

  if (version.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }
  if (version.isError) return <ErrorText error={version.error} />;

  const modules = ordered(version.data.modules);
  const counts = Object.entries(version.data.itemCounts ?? {}).filter(([, n]) => (n ?? 0) > 0);
  const allIds = modules.flatMap((m) => [m.moduleId, ...ordered(m.sections).map((s) => s.sectionId)]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">
            {modules.length} {modules.length === 1 ? 'module' : 'modules'}
          </span>
          {counts.map(([type, n]) => {
            const t = itemType(type);
            return (
              <span key={type} className="inline-flex items-center gap-1">
                · <t.icon className="size-3.5" aria-hidden /> {n} {t.label.toLowerCase()}
              </span>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {modules.length > 0 && (
            <>
              <Button variant="ghost" size="sm" onClick={() => outline.setAll(allIds, true)}>
                <ChevronsUpDownIcon aria-hidden /> Expand all
              </Button>
              <Button variant="ghost" size="sm" onClick={() => outline.setAll(allIds, false)}>
                <ChevronsDownUpIcon aria-hidden /> Collapse all
              </Button>
            </>
          )}
          <Button onClick={() => setModuleDialog({})}>
            <PlusIcon aria-hidden /> Add module
          </Button>
        </div>
      </div>

      {modules.length === 0 ? (
        <Empty className="mt-4 rounded-2xl border border-dashed border-border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon />
            </EmptyMedia>
            <EmptyTitle>No content yet</EmptyTitle>
            <EmptyDescription>Courses are made of modules, modules of sections, and sections of lessons. Start with a module.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => setModuleDialog({})}>Add module</Button>
          </EmptyContent>
        </Empty>
      ) : (
        <SortableList
          items={modules}
          getId={(m) => m.moduleId}
          getLabel={(m) => `Module ${m.name}`}
          onMove={(moduleId, position, next) => {
            if (moveModule.isPending) return;
            moveModule
              .mutateAsync({ versionId, moduleId, to: modulePosition(position), next })
              .catch((e: Error) => toast.error(`The module wasn’t moved: ${e.message}`));
          }}
        >
          <ol className="mt-4 grid gap-4 [&>*]:min-w-0">
            {modules.map((m, i) => (
              <SortableModule
                key={m.moduleId}
                courseId={courseId}
                versionId={versionId}
                module={m}
                index={i}
                outline={outline}
                lockedReason={lockedReason}
                step={(dir) => {
                  const to = stepPosition(modules.map((x) => x.moduleId), i, dir);
                  if (!to || moveModule.isPending) return;
                  moveModule
                    .mutateAsync({ versionId, moduleId: m.moduleId, to: modulePosition(to) })
                    .catch((e: Error) => toast.error(`The module wasn’t moved: ${e.message}`));
                }}
                isFirst={i === 0}
                isLast={i === modules.length - 1}
                onInsert={(where) =>
                  setModuleDialog({ position: where === 'above' ? { beforeModuleId: m.moduleId } : { afterModuleId: m.moduleId } })
                }
              />
            ))}
          </ol>
        </SortableList>
      )}

      <NameDialog
        open={moduleDialog !== false}
        onOpenChange={(o) => !o && setModuleDialog(false)}
        title="New module"
        description="A module is a chapter of the course, e.g. “Getting started”."
        kind="module"
        create={(name, description) => ({ versionId, name, description, position: moduleDialog ? moduleDialog.position : undefined })}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Module / section blocks
// ---------------------------------------------------------------------------

type ModulePosition = { beforeModuleId: string } | { afterModuleId: string };
type SectionPosition = { beforeSectionId: string } | { afterSectionId: string };
type ItemPosition = { beforeItemId: string } | { afterItemId: string };
type Arrange = {
  step: (dir: -1 | 1) => void;
  isFirst: boolean;
  isLast: boolean;
  onInsert: (where: 'above' | 'below') => void;
  /** Why this row can't be reordered right now (sections and modules, with linear progression on). */
  lockedReason?: string;
};

const modulePosition = (p: Position): ModulePosition => ('beforeId' in p ? { beforeModuleId: p.beforeId } : { afterModuleId: p.afterId });
const sectionPosition = (p: Position): SectionPosition => ('beforeId' in p ? { beforeSectionId: p.beforeId } : { afterSectionId: p.afterId });
const itemPosition = (p: Position): ItemPosition => ('beforeId' in p ? { beforeItemId: p.beforeId } : { afterItemId: p.afterId });

function SortableModule(props: Ids & { module: CourseModule; index: number; outline: Outline } & Arrange) {
  const row = useSortableRow(props.module.moduleId, !!props.lockedReason);
  return (
    <li ref={row.setNodeRef} style={row.style} className={cn('group/row', draggingClass(row.isDragging))}>
      <ModuleBlock
        {...props}
        handle={<DragHandle name={`module ${props.module.name}`} handle={row.handle} className="mt-0.5" disabledReason={props.lockedReason} />}
      />
    </li>
  );
}

function ModuleBlock({
  courseId,
  versionId,
  module,
  index,
  outline,
  handle,
  step,
  isFirst,
  isLast,
  onInsert,
  lockedReason,
}: Ids & { module: CourseModule; index: number; outline: Outline; handle: ReactNode } & Arrange) {
  const open = outline.isOpen(module.moduleId, true);
  const setOpen = (value: boolean) => outline.setOpen(module.moduleId, value);
  const [editing, setEditing] = useState(false);
  // Open with no position adds at the end; with one, next to that section.
  const [addingSection, setAddingSection] = useState<false | { position?: SectionPosition }>(false);
  const [deleting, setDeleting] = useState(false);
  const deleteModule = useDeleteModule();
  const moveSection = useMoveSection();
  const sections = ordered(module.sections);
  const moveSectionTo = (sectionId: string, to: Position, next?: CourseSection[]) => {
    if (moveSection.isPending) return;
    moveSection
      .mutateAsync({ versionId, moduleId: module.moduleId, sectionId, to: sectionPosition(to), next })
      .catch((e: Error) => toast.error(`The section wasn’t moved: ${e.message}`));
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-start gap-2 p-4 sm:gap-3 sm:p-5">
        {handle}
        <CollapsibleTrigger
          className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={open ? `Collapse ${module.name}` : `Expand ${module.name}`}
        >
          <ChevronDownIcon className={cn('size-4 transition-transform', !open && '-rotate-90')} aria-hidden />
        </CollapsibleTrigger>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold tracking-wider text-primary uppercase">
            Module {String(index + 1).padStart(2, '0')}
            {module.isHidden && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-muted-foreground normal-case">Hidden</span>}
            <StudyModeBadge node={module} parents={[]} className="ml-2 normal-case" />
            <StrictModeBadge node={module} parents={[]} className="ml-2 normal-case" />
            <LockBadge node={module} parents={[]} className="ml-2 normal-case" />
          </p>
          <h3 className="mt-0.5 font-aleo text-lg leading-snug break-words">{module.name}</h3>
          {/* Two lines, then "Show more" (tap, so it works on phones). */}
          {module.description && <ClampedText className="mt-0.5">{module.description}</ClampedText>}
        </div>
        <InsertButton label={`Add a module below ${module.name}`} onClick={() => onInsert('below')} className="mt-0.5" />
        <RowMenu
          label={`Module ${module.name}`}
          onEdit={() => setEditing(true)}
          onAdd={{ label: 'Add section', run: () => setAddingSection({}) }}
          arrange={{ step, isFirst, isLast, insert: onInsert, noun: 'module', lockedReason }}
          onDelete={() => setDeleting(true)}
          studyMode={{ target: { level: 'module', versionId, moduleId: module.moduleId }, node: module, parents: [] }}
          strictMode={{ target: { level: 'module', versionId, moduleId: module.moduleId }, node: module, parents: [] }}
          contentLock={{ target: { level: 'module', versionId, moduleId: module.moduleId }, node: module, parents: [] }}
        />
      </div>

      <CollapsibleContent>
        <div className="grid gap-3 border-t border-border bg-background/60 p-3 sm:p-4 [&>*]:min-w-0">
          {sections.length === 0 && <p className="px-1 text-sm text-muted-foreground">No sections yet.</p>}
          <SortableList
            items={sections}
            getId={(x) => x.sectionId}
            getLabel={(x) => `Section ${x.name}`}
            onMove={(sectionId, position, next) => moveSectionTo(sectionId, position, next)}
          >
            {sections.map((s, si) => (
              <SortableSection
                key={s.sectionId}
                courseId={courseId}
                versionId={versionId}
                module={module}
                section={s}
                label={`${index + 1}.${si + 1}`}
                outline={outline}
                lockedReason={lockedReason}
                step={(dir) => {
                  const to = stepPosition(sections.map((x) => x.sectionId), si, dir);
                  if (to) moveSectionTo(s.sectionId, to);
                }}
                isFirst={si === 0}
                isLast={si === sections.length - 1}
                onInsert={(where) =>
                  setAddingSection({ position: where === 'above' ? { beforeSectionId: s.sectionId } : { afterSectionId: s.sectionId } })
                }
              />
            ))}
          </SortableList>
          <Button variant="ghost" size="sm" className="w-fit text-muted-foreground" onClick={() => setAddingSection({})}>
            <PlusIcon aria-hidden /> Add section
          </Button>
        </div>
      </CollapsibleContent>

      <NameDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit module"
        kind="module"
        initial={{ name: module.name, description: module.description ?? '' }}
        update={(name, description) => ({ versionId, moduleId: module.moduleId, name, description })}
      />
      <NameDialog
        open={addingSection !== false}
        onOpenChange={(o) => !o && setAddingSection(false)}
        title="New section"
        description={`Sections group lessons inside “${module.name}”.`}
        kind="section"
        create={(name, description) => ({
          versionId,
          moduleId: module.moduleId,
          name,
          description,
          position: addingSection ? addingSection.position : undefined,
        })}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${module.name}”?`}
        description="This removes the module with all its sections and lessons. Students lose access to them."
        confirmLabel="Delete module"
        onConfirm={() => deleteModule.mutateAsync({ versionId, moduleId: module.moduleId })}
      />
    </Collapsible>
  );
}

function SortableSection(props: Ids & { module: CourseModule; section: CourseSection; label: string; outline: Outline } & Arrange) {
  const row = useSortableRow(props.section.sectionId, !!props.lockedReason);
  return (
    <div ref={row.setNodeRef} style={row.style} className={cn('min-w-0', draggingClass(row.isDragging))}>
      <SectionBlock
        {...props}
        handle={<DragHandle name={`section ${props.section.name}`} handle={row.handle} disabledReason={props.lockedReason} />}
      />
    </div>
  );
}

function SectionBlock({
  courseId,
  versionId,
  module,
  section,
  label,
  outline,
  handle,
  step,
  isFirst,
  isLast,
  onInsert,
  lockedReason,
}: Ids & { module: CourseModule; section: CourseSection; label: string; outline: Outline; handle: ReactNode } & Arrange) {
  const moduleId = module.moduleId;
  const open = outline.isOpen(section.sectionId, false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteSection = useDeleteSection();
  const itemsGroupId = (section as unknown as { itemsGroupId?: string }).itemsGroupId ?? '';

  return (
    <Collapsible
      open={open}
      onOpenChange={(value) => outline.setOpen(section.sectionId, value)}
      className="rounded-xl border border-border bg-card"
    >
      <div className="group/row flex items-center gap-1.5 px-2 py-2.5 sm:gap-2">
        {handle}
        <CollapsibleTrigger
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={open ? `Collapse ${section.name}` : `Expand ${section.name}`}
        >
          <ChevronDownIcon className={cn('size-4 transition-transform', !open && '-rotate-90')} aria-hidden />
        </CollapsibleTrigger>
        <span className="w-8 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">{label}</span>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
          {section.name}
          {section.isHidden && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Hidden</span>}
          <StudyModeBadge node={section} parents={[module]} className="ml-2" />
          <StrictModeBadge node={section} parents={[module]} className="ml-2" />
          <LockBadge node={section} parents={[module]} className="ml-2" />
        </p>
        <InsertButton label={`Add a section below ${section.name}`} onClick={() => onInsert('below')} />
        <RowMenu
          label={`Section ${section.name}`}
          onEdit={() => setEditing(true)}
          arrange={{ step, isFirst, isLast, insert: onInsert, noun: 'section', lockedReason }}
          onDelete={() => setDeleting(true)}
          studyMode={{ target: { level: 'section', versionId, moduleId, sectionId: section.sectionId }, node: section, parents: [module] }}
          strictMode={{ target: { level: 'section', versionId, moduleId, sectionId: section.sectionId }, node: section, parents: [module] }}
          contentLock={{ target: { level: 'section', versionId, moduleId, sectionId: section.sectionId }, node: section, parents: [module] }}
        />
      </div>
      {/* Collapsed sections don't mount ItemRows, so their lessons load only when opened. */}
      <CollapsibleContent>
        <ItemRows courseId={courseId} versionId={versionId} module={module} section={section} itemsGroupId={itemsGroupId} />
        <div className="border-t border-border px-2 py-1.5">
          <AddLessonMenu courseId={courseId} versionId={versionId} moduleId={moduleId} sectionId={section.sectionId} />
        </div>
      </CollapsibleContent>

      <NameDialog
        open={editing}
        onOpenChange={setEditing}
        title="Edit section"
        kind="section"
        initial={{ name: section.name, description: section.description ?? '' }}
        update={(name, description) => ({ versionId, moduleId, sectionId: section.sectionId, name, description })}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete “${section.name}”?`}
        description="This removes the section and all its lessons."
        confirmLabel="Delete section"
        onConfirm={() => deleteSection.mutateAsync({ versionId, moduleId, sectionId: section.sectionId })}
      />
    </Collapsible>
  );
}

function ItemRows({ courseId, versionId, module, section, itemsGroupId }: Ids & { module: CourseModule; section: CourseSection; itemsGroupId: string }) {
  const moduleId = module.moduleId;
  const sectionId = section.sectionId;
  const items = useSectionItems(versionId, moduleId, sectionId);
  const deleteItem = useDeleteItem();
  const moveItem = useMoveItem();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  if (items.isPending) return <div className="border-t border-border px-3.5 py-3"><Skeleton className="h-5 w-1/2" /></div>;
  if (items.isError) return <ErrorText error={items.error} className="border-t border-border px-3.5 py-3" />;
  // The section's own "Add lesson" sits right below, so the empty state is just text.
  if (items.data.length === 0) return <p className="border-t border-border px-3.5 py-3 text-sm text-muted-foreground">No lessons yet.</p>;

  const lessons = [...items.data].sort((a, b) => a.order.localeCompare(b.order));
  const move = (itemId: string, to: Position, next?: typeof lessons) => {
    // Ignored, not disabled, while a move is saving: disabling would drop keyboard focus.
    if (moveItem.isPending) return;
    // mutateAsync, not mutate's onError: TanStack Query skips per-call callbacks after unmount.
    moveItem
      .mutateAsync({ versionId, moduleId, sectionId, itemId, to: itemPosition(to), next })
      .catch((e: Error) => toast.error(`The lesson wasn’t moved: ${e.message}`));
  };

  return (
    <>
      <SortableList items={lessons} getId={(i) => i._id} getLabel={(i) => i.name} onMove={(id, position, next) => move(id, position, next)}>
        <ul className="divide-y divide-border border-t border-border">
          {lessons.map((item, index) => (
            <LessonRow
              key={item._id}
              courseId={courseId}
              versionId={versionId}
              module={module}
              section={section}
              item={item}
              arrange={{
                step: (dir) => {
                  const to = stepPosition(lessons.map((l) => l._id), index, dir);
                  if (to) move(item._id, to);
                },
                isFirst: index === 0,
                isLast: index === lessons.length - 1,
              }}
              onOpen={() =>
                void navigate({ to: '/admin/courses/$courseId/$versionId/lesson', params: { courseId, versionId }, search: { module: moduleId, section: sectionId, item: item._id } })
              }
              onDelete={itemsGroupId ? () => setDeleting({ id: item._id, name: item.name }) : undefined}
            />
          ))}
        </ul>
      </SortableList>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete “${deleting?.name ?? ''}”?`}
        description="Students lose this lesson and any progress on it."
        confirmLabel="Delete lesson"
        onConfirm={() => deleteItem.mutateAsync({ courseId, itemsGroupId, itemId: deleting!.id, versionId })}
      />
    </>
  );
}

type SectionItem = NonNullable<ReturnType<typeof useSectionItems>['data']>[number];

function LessonRow({
  courseId,
  versionId,
  module,
  section,
  item,
  arrange,
  onOpen,
  onDelete,
}: Ids & {
  module: CourseModule;
  section: CourseSection;
  item: SectionItem;
  arrange: Omit<Arrange, 'onInsert'>;
  onOpen: () => void;
  onDelete?: () => void;
}) {
  const moduleId = module.moduleId;
  const sectionId = section.sectionId;
  const row = useSortableRow(item._id);
  const navigate = useNavigate();
  const t = itemType(item.type);
  const editable = EDITABLE.includes(item.type);
  const addLesson = (type: NewLessonType, where: 'above' | 'below') =>
    void navigate({
      to: '/admin/courses/$courseId/$versionId/lesson',
      params: { courseId, versionId },
      search: { module: moduleId, section: sectionId, type, ...(where === 'above' ? { before: item._id } : { after: item._id }) },
    });
  return (
    <li
      ref={row.setNodeRef}
      style={row.style}
      className={cn('group/row flex items-center gap-1.5 bg-card px-2 py-2 transition-colors hover:bg-muted/40 sm:gap-2.5 sm:px-3', draggingClass(row.isDragging))}
    >
      <DragHandle name={item.name} handle={row.handle} />
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-md', t.tone)}>
        <t.icon className="size-3.5" aria-hidden />
      </span>
      {editable ? (
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 truncate text-left text-sm hover:underline hover:underline-offset-4">
          {item.name}
        </button>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
      )}
      <span className="hidden text-xs text-muted-foreground sm:inline">{t.label}</span>
      {item.isOptional && <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">Optional</span>}
      <StudyModeBadge node={item} parents={[section, module]} />
      <StrictModeBadge node={item} parents={[section, module]} />
      <LockBadge node={item} parents={[section, module]} />
      <AddLessonMenu
        courseId={courseId}
        versionId={versionId}
        moduleId={moduleId}
        sectionId={sectionId}
        position={{ after: item._id }}
        trigger={<InsertTrigger label={`Add a lesson below ${item.name}`} />}
      />
      <RowMenu
        label={`Lesson ${item.name}`}
        onEdit={editable ? onOpen : undefined}
        onDelete={onDelete}
        arrange={{ ...arrange, insertLesson: addLesson, noun: 'lesson' }}
        studyMode={{
          target: { level: 'item', versionId, moduleId, sectionId, itemId: item._id },
          node: item,
          parents: [section, module],
        }}
        strictMode={{
          target: { level: 'item', versionId, moduleId, sectionId, itemId: item._id },
          node: item,
          parents: [section, module],
        }}
        contentLock={{
          target: { level: 'item', versionId, moduleId, sectionId, itemId: item._id },
          node: item,
          parents: [section, module],
        }}
      />
    </li>
  );
}

/** Lesson types the studio editors handle. */
const EDITABLE = ['VIDEO', 'BLOG', 'QUIZ', 'FEEDBACK'];
type NewLessonType = 'VIDEO' | 'BLOG' | 'QUIZ' | 'FEEDBACK';
const NEW_LESSONS: readonly (readonly [NewLessonType, string])[] = [
  ['VIDEO', 'A YouTube video, or a clip of one'],
  ['BLOG', 'Text with headings, images and links'],
  ['QUIZ', 'Questions to check understanding'],
  ['FEEDBACK', 'A short form about the lesson before it'],
];
const lessonLabel = (type: NewLessonType) => (itemType(type).label === 'Reading' ? 'Article' : itemType(type).label);

/** The "+" shown on a row on hover or keyboard focus (always on touch screens), adding below it. */
const insertClass =
  'shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100 [@media(hover:none)]:opacity-100';

function InsertTrigger({ label, className, ...props }: { label: string; className?: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="icon-xs" aria-label={label} title={label} className={cn(insertClass, className)} {...props}>
      <PlusIcon aria-hidden />
    </Button>
  );
}

function InsertButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return <InsertTrigger label={label} onClick={onClick} className={className} />;
}

function AddLessonMenu({
  courseId,
  versionId,
  moduleId,
  sectionId,
  position,
  trigger,
}: Ids & {
  moduleId: string;
  sectionId: string;
  /** Create next to this lesson instead of at the end. */
  position?: { after: string } | { before: string };
  /** A custom trigger (e.g. a row's "+"); defaults to an "Add lesson" button. */
  trigger?: React.ReactElement;
}) {
  const navigate = useNavigate();
  const go = (type: NewLessonType) =>
    void navigate({ to: '/admin/courses/$courseId/$versionId/lesson', params: { courseId, versionId }, search: { module: moduleId, section: sectionId, type, ...position } });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger ?? <Button variant="ghost" size="sm" className="text-muted-foreground" />}>
        {trigger ? undefined : (
          <>
            <PlusIcon aria-hidden /> Add lesson
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {NEW_LESSONS.map(([type, help]) => {
          const t = itemType(type);
          return (
            <DropdownMenuItem key={type} onClick={() => go(type)} className="items-start gap-3 py-2">
              <span className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-md', t.tone)}>
                <t.icon className="size-3.5" />
              </span>
              <span>
                <span className="block font-medium">{lessonLabel(type)}</span>
                <span className="block text-xs text-muted-foreground">{help}</span>
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type RowArrange = {
  step: (dir: -1 | 1) => void;
  isFirst: boolean;
  isLast: boolean;
  noun: 'module' | 'section' | 'lesson';
  /** Add a module/section next to this one. */
  insert?: (where: 'above' | 'below') => void;
  /** Add a lesson of a type next to this one. */
  insertLesson?: (type: NewLessonType, where: 'above' | 'below') => void;
  /** Why Move up/down are unavailable right now. */
  lockedReason?: string;
};

function InsertItems({ arrange, where }: { arrange: RowArrange; where: 'above' | 'below' }) {
  const label = where === 'above' ? 'Add above' : 'Add below';
  const Icon = where === 'above' ? BetweenHorizontalStartIcon : BetweenHorizontalEndIcon;
  if (arrange.insertLesson) {
    const insertLesson = arrange.insertLesson;
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Icon /> {label}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-40">
          {NEW_LESSONS.map(([type]) => {
            const t = itemType(type);
            return (
              <DropdownMenuItem key={type} onClick={() => insertLesson(type, where)}>
                <t.icon /> {lessonLabel(type)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  }
  if (!arrange.insert) return null;
  const insert = arrange.insert;
  return (
    <DropdownMenuItem onClick={() => insert(where)}>
      <Icon /> {label}
    </DropdownMenuItem>
  );
}

function RowMenu({
  label,
  onEdit,
  onAdd,
  onDelete,
  arrange,
  studyMode,
  strictMode,
  contentLock,
}: {
  label: string;
  onEdit?: () => void;
  onAdd?: { label: string; run: () => void };
  onDelete?: () => void;
  arrange?: RowArrange;
  studyMode?: StudyModeMenuProps;
  strictMode?: StrictModeMenuProps;
  contentLock?: ContentLockMenuProps;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${label}: actions`} className="shrink-0 text-muted-foreground" />}>
        <MoreHorizontalIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {onEdit && (
          <DropdownMenuItem onClick={onEdit}>
            <PencilIcon /> Edit
          </DropdownMenuItem>
        )}
        {onAdd && (
          <DropdownMenuItem onClick={onAdd.run}>
            <PlusIcon /> {onAdd.label}
          </DropdownMenuItem>
        )}
        {arrange && (
          <>
            <InsertItems arrange={arrange} where="above" />
            <InsertItems arrange={arrange} where="below" />
            {!(arrange.isFirst && arrange.isLast) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={arrange.isFirst || !!arrange.lockedReason} onClick={() => arrange.step(-1)}>
                  <ArrowUpIcon /> Move up
                </DropdownMenuItem>
                <DropdownMenuItem disabled={arrange.isLast || !!arrange.lockedReason} onClick={() => arrange.step(1)}>
                  <ArrowDownIcon /> Move down
                </DropdownMenuItem>
                {arrange.lockedReason && <p className="px-2 pb-1.5 text-xs text-muted-foreground">{arrange.lockedReason}.</p>}
              </>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {studyMode && <StudyModeSubmenu {...studyMode} />}
        {strictMode && <StrictModeSubmenu {...strictMode} />}
        {contentLock && <ContentLockSubmenu {...contentLock} />}
        {onDelete && (
          <>
            {(onEdit || onAdd || studyMode || strictMode) && <DropdownMenuSeparator />}
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <TrashIcon /> Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Study mode
// ---------------------------------------------------------------------------

/**
 * What a node inherits when it has no setting of its own: its parents
 * (nearest first — section then module for an item), or allowed at the top.
 */
function inheritedStudyMode(parents: StudyModeNode[]) {
  const [nearest, outer] = parents;
  if (parents.length === 2) return resolveStudyMode(undefined, nearest, outer);
  if (parents.length === 1) return resolveStudyMode(undefined, undefined, nearest);
  return resolveStudyMode(undefined, undefined, undefined);
}

/**
 * "Study mode off" when off here or inherited off ("(inherited)"), and "Study
 * mode on" only where a node turns it back on inside something that's off.
 * Nothing when study mode is simply allowed by default.
 */
function StudyModeBadge({ node, parents, className }: { node: StudyModeNode; parents: StudyModeNode[]; className?: string }) {
  const own = node.studyModeEnabled ?? null;
  const inherited = inheritedStudyMode(parents);
  if (own === false)
    return (
      <Badge variant="secondary" className={className}>
        Study mode off
      </Badge>
    );
  if (own === true && !inherited.allowed)
    return (
      <Badge variant="outline" className={className}>
        Study mode on
      </Badge>
    );
  if (own === null && !inherited.allowed)
    return (
      <Badge variant="outline" className={cn('text-muted-foreground', className)}>
        Study mode off (inherited)
      </Badge>
    );
  return null;
}

type StudyModeMenuProps = { target: StudyModeTarget; node: StudyModeNode; parents: StudyModeNode[] };
const STUDY_VALUE = { inherit: null, on: true, off: false } as const;

/** Inherit / On / Off for a module's, section's or lesson's study mode. Shows the saved value only. */
function StudyModeSubmenu({ target, node, parents }: StudyModeMenuProps) {
  const setStudyMode = useSetStudyMode();
  const own = node.studyModeEnabled ?? null;
  const current = own === null ? 'inherit' : own ? 'on' : 'off';
  const inherited = inheritedStudyMode(parents).allowed ? 'on' : 'off';
  const choose = (value: string) => {
    if (value === current || !(value in STUDY_VALUE)) return;
    // mutateAsync, not mutate's onError: picking an option closes (unmounts)
    // this menu, and TanStack Query skips per-call callbacks after unmount.
    setStudyMode
      .mutateAsync({ target, value: STUDY_VALUE[value as keyof typeof STUDY_VALUE] })
      .catch((e: Error) => toast.error(`Study mode wasn’t saved: ${e.message}`));
  };
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <GraduationCapIcon /> Study mode
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
        <DropdownMenuRadioGroup value={current} onValueChange={choose}>
          <DropdownMenuRadioItem closeOnClick value="inherit">Inherit ({inherited})</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="on">On: students may study it on any device</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="off">Off: strict mode only</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Strict mode
// ---------------------------------------------------------------------------

type StrictModeNode = { strictModeEnabled?: boolean | null };

function resolveStrictMode(item: StrictModeNode | undefined, section: StrictModeNode | undefined, module: StrictModeNode | undefined) {
  if (item?.strictModeEnabled != null) return { enabled: item.strictModeEnabled };
  if (section?.strictModeEnabled != null) return { enabled: section.strictModeEnabled };
  if (module?.strictModeEnabled != null) return { enabled: module.strictModeEnabled };
  return { enabled: true };
}

function inheritedStrictMode(parents: StrictModeNode[]) {
  const [nearest, outer] = parents;
  if (parents.length === 2) return resolveStrictMode(undefined, nearest, outer);
  if (parents.length === 1) return resolveStrictMode(undefined, undefined, nearest);
  return resolveStrictMode(undefined, undefined, undefined);
}

function StrictModeBadge({ node, parents, className }: { node: StrictModeNode; parents: StrictModeNode[]; className?: string }) {
  const own = node.strictModeEnabled ?? null;
  const inherited = inheritedStrictMode(parents);
  if (own === false)
    return (
      <Badge variant="secondary" className={className}>
        Removed from strict mode
      </Badge>
    );
  if (own === true && !inherited.enabled)
    return (
      <Badge variant="outline" className={className}>
        In strict mode
      </Badge>
    );
  if (own === null && !inherited.enabled)
    return (
      <Badge variant="outline" className={cn('text-muted-foreground', className)}>
        Removed from strict mode (inherited)
      </Badge>
    );
  return null;
}

type StrictModeMenuProps = { target: StudyModeTarget; node: StrictModeNode; parents: StrictModeNode[] };
const STRICT_VALUE = { inherit: null, on: true, off: false } as const;

/** Inherit / On / Off for a module's, section's or lesson's strict mode. Shows the saved value only. */
function StrictModeSubmenu({ target, node, parents }: StrictModeMenuProps) {
  const setStrictMode = useSetStrictMode();
  const own = node.strictModeEnabled ?? null;
  const current = own === null ? 'inherit' : own ? 'on' : 'off';
  const inherited = inheritedStrictMode(parents).enabled ? 'on' : 'off';
  const choose = (value: string) => {
    if (value === current || !(value in STRICT_VALUE)) return;
    setStrictMode
      .mutateAsync({ target, value: STRICT_VALUE[value as keyof typeof STRICT_VALUE] })
      .catch((e: Error) => toast.error(`Strict mode wasn’t saved: ${e.message}`));
  };
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <ShieldCheckIcon /> Strict mode
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
        <DropdownMenuRadioGroup value={current} onValueChange={choose}>
          <DropdownMenuRadioItem closeOnClick value="inherit">Inherit ({inherited})</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="on">On: counts towards strict progress</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="off">Off: removed from strict mode</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Content lock
// ---------------------------------------------------------------------------

/** Whether a node is locked when it has no setting of its own. */
function inheritedLock(parents: ContentLockNode[]) {
  const [nearest, outer] = parents;
  if (parents.length === 2) return resolveContentLock(undefined, nearest, outer).locked;
  if (parents.length === 1) return resolveContentLock(undefined, undefined, nearest).locked;
  return false;
}

/**
 * "Locked" when locked here or inherited ("(inherited)"), and "Open" only where
 * a node stays open inside something locked. Nothing when simply open.
 */
function LockBadge({ node, parents, className }: { node: ContentLockNode; parents: ContentLockNode[]; className?: string }) {
  const own = node.isLocked ?? null;
  const inherited = inheritedLock(parents);
  if (own === true)
    return (
      <Badge variant="secondary" className={className}>
        Locked
      </Badge>
    );
  if (own === false && inherited)
    return (
      <Badge variant="outline" className={className}>
        Open
      </Badge>
    );
  if (own === null && inherited)
    return (
      <Badge variant="outline" className={cn('text-muted-foreground', className)}>
        Locked (inherited)
      </Badge>
    );
  return null;
}

type ContentLockMenuProps = { target: StudyModeTarget; node: ContentLockNode; parents: ContentLockNode[] };
const LOCK_VALUE = { inherit: null, locked: true, open: false } as const;

/** Inherit / Locked / Open for a module, section or lesson. Shows the saved value only. */
function ContentLockSubmenu({ target, node, parents }: ContentLockMenuProps) {
  const setLock = useSetContentLock();
  const own = node.isLocked ?? null;
  const current = own === null ? 'inherit' : own ? 'locked' : 'open';
  const choose = (value: string) => {
    if (value === current || !(value in LOCK_VALUE)) return;
    // mutateAsync, not mutate's onError: picking an option closes (unmounts)
    // this menu, and TanStack Query skips per-call callbacks after unmount.
    setLock
      .mutateAsync({ target, value: LOCK_VALUE[value as keyof typeof LOCK_VALUE] })
      .catch((e: Error) => toast.error(`The lock wasn’t saved: ${e.message}`));
  };
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <LockIcon /> Lock
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
        <DropdownMenuRadioGroup value={current} onValueChange={choose}>
          <DropdownMenuRadioItem closeOnClick value="inherit">Inherit ({inheritedLock(parents) ? 'locked' : 'open'})</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="locked">Locked: closed to students</DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="open">Open: students can reach it</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

type ModuleArgs = { versionId: string; name: string; description: string; position?: ModulePosition };
type ModuleUpdateArgs = { versionId: string; name: string; description: string; moduleId: string };
type SectionArgs = ModuleUpdateArgs & { position?: SectionPosition };
type SectionUpdateArgs = ModuleUpdateArgs & { sectionId: string };

/** Create or rename a module/section (both are just a name and a description). */
function NameDialog(
  props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description?: string;
    initial?: { name: string; description: string };
  } & (
    | { kind: 'module'; create: (name: string, description: string) => ModuleArgs; update?: never }
    | { kind: 'module'; update: (name: string, description: string) => ModuleUpdateArgs; create?: never }
    | { kind: 'section'; create: (name: string, description: string) => SectionArgs; update?: never }
    | { kind: 'section'; update: (name: string, description: string) => SectionUpdateArgs; create?: never }
  ),
) {
  const createModule = useCreateModule();
  const updateModule = useUpdateModule();
  const createSection = useCreateSection();
  const updateSection = useUpdateSection();
  const [name, setName] = useState(props.initial?.name ?? '');
  const [description, setDescription] = useState(props.initial?.description ?? '');

  const mutation =
    props.kind === 'module' ? (props.create ? createModule : updateModule) : props.create ? createSection : updateSection;

  function close(next: boolean) {
    props.onOpenChange(next);
    if (!next) {
      setName(props.initial?.name ?? '');
      setDescription(props.initial?.description ?? '');
      mutation.reset();
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (props.kind === 'module') {
      if (props.create) await createModule.mutateAsync(props.create(name, description));
      else await updateModule.mutateAsync(props.update(name, description));
    } else if (props.create) await createSection.mutateAsync(props.create(name, description));
    else await updateSection.mutateAsync(props.update(name, description));
    close(false);
  }

  const id = `${props.kind}-${props.create ? 'new' : 'edit'}`;
  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description && <DialogDescription>{props.description}</DialogDescription>}
        </DialogHeader>
        <form id={id} onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="grid gap-4">
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-description`}>Description</FieldLabel>
            <Textarea id={`${id}-description`} value={description} onChange={(e) => setDescription(e.target.value)} required rows={3} />
          </Field>
          {mutation.isError && <ErrorText error={mutation.error} />}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form={id} disabled={mutation.isPending}>
            {mutation.isPending && <Spinner className="size-4" />}
            {props.create ? 'Add' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

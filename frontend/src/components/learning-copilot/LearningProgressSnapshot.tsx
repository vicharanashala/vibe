import { Activity, BookOpen, CheckCircle2, CircleDashed, GraduationCap, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUserEnrollmentStats, useUserEnrollmentsDetails } from "@/hooks/hooks";
import { toCourseAnalytics } from "@/components/analytics/analytics-utils";
import { useAuthStore } from "@/store/auth-store";

export function LearningProgressSnapshot() {
  const token = useAuthStore((state) => state.token);
  const enabled = Boolean(token);
  const details = useUserEnrollmentsDetails(enabled, "", "STUDENT");
  const stats = useUserEnrollmentStats(enabled);
  const rawCourses = ((details.data as any)?.enrollments || []) as any[];
  const courses = rawCourses.map((entry, index) => toCourseAnalytics(entry, index));
  const overallProgress = Math.round(stats.data?.overallProgress ?? (courses.length ? courses.reduce((sum, course) => sum + course.progress, 0) / courses.length : 0));
  const completedItems = stats.data?.completedItems ?? courses.reduce((sum, course) => sum + course.completedItems, 0);
  const totalItems = stats.data?.totalItems ?? courses.reduce((sum, course) => sum + course.totalItems, 0);
  const activeCourses = courses.filter((course) => course.progress < 100).length;
  const isLoading = details.isLoading || stats.isLoading;

  if (isLoading) return <section className="rounded-3xl border border-neutral-200/80 bg-white p-6 shadow-sm dark:border-white/[0.07] dark:bg-white/[0.03]"><Skeleton className="h-6 w-52" /><div className="mt-5 grid gap-3 sm:grid-cols-3"><Skeleton className="h-24 rounded-2xl" /><Skeleton className="h-24 rounded-2xl" /><Skeleton className="h-24 rounded-2xl" /></div></section>;

  if (details.error || stats.error) return <section className="rounded-3xl border border-amber-200 bg-amber-50/60 p-6 dark:border-amber-400/20 dark:bg-amber-400/[0.06]"><p className="text-sm font-semibold text-foreground">Progress snapshot unavailable</p><p className="mt-1 text-xs text-muted-foreground">We could not load your live course progress right now.</p><Button variant="outline" size="sm" className="mt-4 rounded-xl" onClick={() => { void details.refetch(); void stats.refetch(); }}><RefreshCw className="mr-2 h-3.5 w-3.5" /> Try again</Button></section>;

  return <section className="rounded-3xl border border-neutral-200/80 bg-white p-6 shadow-sm ring-1 ring-black/[0.02] dark:border-white/[0.07] dark:bg-white/[0.03] sm:p-7"><div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">Live learning data</p><h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">Your progress snapshot</h2><p className="mt-1 text-sm text-muted-foreground">Based on course activity recorded by ViBe.</p></div><Activity className="hidden h-5 w-5 text-primary sm:block" /></div><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl bg-emerald-50/80 p-4 dark:bg-emerald-400/[0.07]"><div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Overall progress</div><p className="mt-2 text-2xl font-bold text-foreground">{overallProgress}%</p><div className="mt-3 h-2 overflow-hidden rounded-full bg-emerald-100 dark:bg-emerald-400/10"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(overallProgress, 100)}%` }} /></div></div><div className="rounded-2xl bg-blue-50/80 p-4 dark:bg-blue-400/[0.07]"><div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><BookOpen className="h-4 w-4 text-blue-600" /> Activities completed</div><p className="mt-2 text-2xl font-bold text-foreground">{completedItems}<span className="text-sm font-medium text-muted-foreground"> / {totalItems}</span></p><p className="mt-2 text-xs text-muted-foreground">Recorded learning items</p></div><div className="rounded-2xl bg-violet-50/80 p-4 dark:bg-violet-400/[0.07]"><div className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><GraduationCap className="h-4 w-4 text-violet-600" /> Active courses</div><p className="mt-2 text-2xl font-bold text-foreground">{activeCourses}</p><p className="mt-2 text-xs text-muted-foreground">{courses.length} enrolled course{courses.length === 1 ? "" : "s"}</p></div></div>{courses.length > 0 && <div className="mt-5 space-y-3">{courses.slice(0, 3).map((course) => <div key={course.id} className="flex items-center gap-3 rounded-xl border border-neutral-100 p-3 dark:border-white/[0.07]"><CircleDashed className="h-4 w-4 shrink-0 text-primary" /><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-3"><p className="truncate text-xs font-semibold text-foreground">{course.name}</p><span className="text-xs font-bold text-foreground">{course.progress}%</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-100 dark:bg-white/[0.08]"><div className="h-full rounded-full bg-primary" style={{ width: `${course.progress}%` }} /></div></div></div>)}</div>}</section>;
}

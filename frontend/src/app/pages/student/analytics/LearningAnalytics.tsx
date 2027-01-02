import { useEffect, useMemo, useState } from "react";
import { RefreshCw, BookOpen, Target, GraduationCap, Activity } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { useUserEnrollments, useUserEnrollmentsDetails, useUserEnrollmentStats } from "@/hooks/hooks";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { bufferToHex } from "@/utils/helpers";
import {
  toCourseAnalytics,
  aggregateContentMix,
  averageQuizPercent,
} from "@/components/analytics/analytics-utils";
import { ContentMixCard } from "@/components/analytics/ContentMixCard";
import { QuizPerformanceCard } from "@/components/analytics/QuizPerformanceCard";
import { VelocityCard } from "@/components/analytics/VelocityCard";
import { CourseBreakdownTable } from "@/components/analytics/CourseBreakdownTable";
import { ConceptMasteryWidget } from "@/components/dashboard/ConceptMasteryWidget";
import { RecommendationCard } from "@/components/dashboard/RecommendationCard";

export default function LearningAnalytics() {
  const { token } = useAuthStore();
  const enabled = !!token;
  const [selectedEnrollmentKey, setSelectedEnrollmentKey] = useState("");

  // Details has rich per-type + quiz counts; plain enrollments reliably carries
  // lesson totals. We use details as the source and backfill lessons from
  // enrollments where details is sparse.
  const { data: detailsData, isLoading: detailsLoading, refetch } = useUserEnrollmentsDetails(enabled, "", "STUDENT");
  const { data: enrollmentsData, isLoading: enrollmentsLoading } = useUserEnrollments(1, 100, enabled);
  const { data: stats, isLoading: statsLoading } = useUserEnrollmentStats(enabled);

  const lessonsByVersion = useMemo(() => {
    const m = new Map<string, { total: number; done: number }>();
    ((enrollmentsData as any)?.enrollments || []).forEach((e: any) => {
      const key = bufferToHex(e.courseVersionId as string);
      m.set(key, { total: Number(e.contentCounts?.totalItems ?? 0), done: Number(e.completedItems ?? 0) });
    });
    return m;
  }, [enrollmentsData]);

  const courses = useMemo(
    () =>
      ((detailsData as any)?.enrollments || []).map((e: any, i: number) => {
        const c = toCourseAnalytics(e, i);
        if (c.totalItems === 0) {
          const fb = lessonsByVersion.get(bufferToHex(e.courseVersionId as string));
          if (fb && fb.total > 0) {
            c.totalItems = fb.total;
            c.completedItems = fb.done;
            c.remaining = Math.max(fb.total - fb.done, 0);
          }
        }
        return c;
      }),
    [detailsData, lessonsByVersion],
  );

  const contentMix = useMemo(() => aggregateContentMix(courses), [courses]);
  const avgQuiz = useMemo(() => averageQuizPercent(courses), [courses]);

  const overallProgress = Math.round(stats?.overallProgress ?? 0);
  const completedCourses = stats?.completedCourses ?? courses.filter((c: any) => c.progress >= 100).length;
  const totalCourses = stats?.totalCourses ?? courses.length;
  // Sum lessons from per-course data (the stats aggregate often reports 0 here).
  const summedCompleted = courses.reduce((s: number, c: any) => s + c.completedItems, 0);
  const summedTotal = courses.reduce((s: number, c: any) => s + c.totalItems, 0);
  const completedItems = summedTotal > 0 ? summedCompleted : (stats?.completedItems ?? 0);
  const totalItems = summedTotal > 0 ? summedTotal : (stats?.totalItems ?? 0);
  const activeCourses = courses.filter((c: any) => c.progress < 100).length;
  const enrollmentEntries = ((detailsData as any)?.enrollments || []) as any[];
  const getEnrollmentKey = (entry: any) =>
    `${bufferToHex(entry?.courseId as string)}:${bufferToHex(entry?.courseVersionId as string)}`;

  useEffect(() => {
    const firstKey = enrollmentEntries.length > 0 ? getEnrollmentKey(enrollmentEntries[0]) : "";
    const selectedStillExists = enrollmentEntries.some(
      (entry: any) => getEnrollmentKey(entry) === selectedEnrollmentKey,
    );
    if (!selectedStillExists) {
      setSelectedEnrollmentKey(firstKey);
    }
  }, [enrollmentEntries, selectedEnrollmentKey]);

  const selectedEnrollment =
    enrollmentEntries.find((entry: any) => getEnrollmentKey(entry) === selectedEnrollmentKey) ||
    enrollmentEntries[0];
  const conceptCourseId = selectedEnrollment ? bufferToHex(selectedEnrollment.courseId as string) : "";
  const conceptVersionId = selectedEnrollment ? bufferToHex(selectedEnrollment.courseVersionId as string) : "";

  const isLoading = detailsLoading || enrollmentsLoading || statsLoading;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title="Learning Analytics"
        description="Insights into your progress, pace and performance"
        actions={
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Refresh
          </Button>
        }
      />

      {isLoading ? (
        <AnalyticsSkeleton />
      ) : courses.length === 0 ? (
        <EmptyState
          title="No analytics yet"
          description="Enroll in a course and start learning to see your analytics here."
        />
      ) : (
        <>
          {/* Headline KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard tone="emerald" icon={<Target className="h-5 w-5" />} value={`${overallProgress}%`} label="Overall Progress" sublabel="Across all courses" />
            <StatCard tone="blue" icon={<Activity className="h-5 w-5" />} value={`${activeCourses}`} label="Active Courses" sublabel="Currently in progress" />
            <StatCard tone="violet" icon={<GraduationCap className="h-5 w-5" />} value={`${completedCourses}/${totalCourses}`} label="Courses Completed" sublabel="Fully finished" />
            <StatCard tone="amber" icon={<BookOpen className="h-5 w-5" />} value={`${completedItems}/${totalItems}`} label="Lessons Completed" sublabel="Items finished" />
          </div>

          {/* Pace + content mix + quiz performance */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <VelocityCard courses={courses} />
            <ContentMixCard mix={contentMix} />
            <QuizPerformanceCard courses={courses} average={avgQuiz} />
          </div>

          {/* Per-course breakdown */}
          <CourseBreakdownTable courses={courses} />

          {enrollmentEntries.length > 1 && (
            <div className="flex items-center justify-between rounded-lg border px-4 py-3">
              <div>
                <p className="text-sm font-medium text-foreground">Concept analytics course</p>
                <p className="text-xs text-muted-foreground">Choose which enrolled course to analyze</p>
              </div>
              <Select
                value={getEnrollmentKey(selectedEnrollment)}
                onValueChange={(value) => setSelectedEnrollmentKey(value)}
              >
                <SelectTrigger className="w-[260px]" aria-label="Concept analytics course">
                  <SelectValue placeholder="Select a course" />
                </SelectTrigger>
                <SelectContent>
                  {enrollmentEntries.map((entry: any) => (
                    <SelectItem key={getEnrollmentKey(entry)} value={getEnrollmentKey(entry)}>
                      {entry.course?.name || "Course"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {conceptCourseId && conceptVersionId && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <ConceptMasteryWidget
                courseId={conceptCourseId}
                courseVersionId={conceptVersionId}
              />
              <RecommendationCard
                courseId={conceptCourseId}
                versionId={conceptVersionId}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-56 rounded-2xl" />)}
      </div>
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}

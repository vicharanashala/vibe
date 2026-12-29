import { useMemo } from "react";
import { RefreshCw, BookOpen, Target, GraduationCap, Activity } from "lucide-react";
import { useAuthStore } from "@/store/auth-store";
import { useUserEnrollments, useUserEnrollmentsDetails, useUserEnrollmentStats } from "@/hooks/hooks";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { bufferToHex } from "@/utils/helpers";
import {
  toCourseAnalytics,
  aggregateContentMix,
  averageQuizPercent,
  CourseAnalytics,
} from "@/components/analytics/analytics-utils";
import { ContentMixCard } from "@/components/analytics/ContentMixCard";
import { QuizPerformanceCard } from "@/components/analytics/QuizPerformanceCard";
import { VelocityCard } from "@/components/analytics/VelocityCard";
import { CourseBreakdownTable } from "@/components/analytics/CourseBreakdownTable";
import { LearningConsistencyCalendar } from "@/components/analytics/LearningConsistencyCalendar";

const DEMO_COURSES: CourseAnalytics[] = [
  {
    id: "demo-course-mern:demo-v1",
    name: "MERN Stack Development - Summership 2026",
    progress: 100,
    completedItems: 565,
    totalItems: 565,
    remaining: 0,
    videos: { done: 280, total: 280 },
    quizzes: { done: 260, total: 260 },
    articles: { done: 25, total: 25 },
    projects: { done: 0, total: 0 },
    quizScore: 3623,
    quizMaxScore: 4368,
    quizPercent: 83,
    status: "completed",
  },
  {
    id: "demo-course-ai:demo-v1",
    name: "Fundamentals of AI - Summership 2026",
    progress: 100,
    completedItems: 314,
    totalItems: 314,
    remaining: 0,
    videos: { done: 155, total: 155 },
    quizzes: { done: 144, total: 144 },
    articles: { done: 15, total: 15 },
    projects: { done: 0, total: 0 },
    quizScore: 416,
    quizMaxScore: 464,
    quizPercent: 90,
    status: "completed",
  },
  {
    id: "demo-course-onboarding:demo-v1",
    name: "Internship - Onboarding",
    progress: 100,
    completedItems: 22,
    totalItems: 22,
    remaining: 0,
    videos: { done: 11, total: 11 },
    quizzes: { done: 8, total: 8 },
    articles: { done: 2, total: 2 },
    projects: { done: 0, total: 0 },
    quizScore: 100,
    quizMaxScore: 110,
    quizPercent: 91,
    status: "completed",
  },
];

export default function LearningAnalytics() {
  const { token } = useAuthStore();
  const enabled = !!token;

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

  const isDemo = import.meta.env.DEV && (import.meta.env.VITE_CALENDAR_DEMO === "true" || !token);

  const displayCourses = useMemo(() => {
    if (courses.length > 0) return courses;
    if (isDemo) return DEMO_COURSES;
    return [];
  }, [courses, isDemo]);

  const courseNames = useMemo(() => {
    const names: Record<string, string> = {};
    const toId = (value: any): string => {
      if (value == null) return "";
      if (typeof value === "string") return value;
      if (value?.buffer?.data) return bufferToHex(value);
      if (value?._id != null) return toId(value._id);
      return String(value);
    };

    ((detailsData as any)?.enrollments || []).forEach((entry: any) => {
      const courseId = toId(entry.courseId ?? entry.course?._id);
      const versionId = toId(entry.courseVersionId ?? entry.versionId);
      const name = entry.course?.name ?? entry.courseName;
      if (courseId && versionId && name) {
        names[courseId + ":" + versionId] = name;
      }
    });

    if (Object.keys(names).length === 0 && isDemo) {
      DEMO_COURSES.forEach((c) => {
        names[c.id] = c.name;
      });
    }

    return names;
  }, [detailsData, isDemo]);

  const contentMix = useMemo(() => aggregateContentMix(displayCourses), [displayCourses]);
  const avgQuiz = useMemo(() => averageQuizPercent(displayCourses), [displayCourses]);

  const usingDemo = courses.length === 0 && displayCourses.length > 0;
  const overallProgress = usingDemo ? 100 : Math.round(stats?.overallProgress ?? 0);
  const completedCourses = usingDemo
    ? displayCourses.filter((c: any) => c.progress >= 100).length
    : (stats?.completedCourses ?? courses.filter((c: any) => c.progress >= 100).length);
  const totalCourses = usingDemo ? displayCourses.length : (stats?.totalCourses ?? courses.length);
  // Sum lessons from per-course data (the stats aggregate often reports 0 here).
  const summedCompleted = displayCourses.reduce((s: number, c: any) => s + c.completedItems, 0);
  const summedTotal = displayCourses.reduce((s: number, c: any) => s + c.totalItems, 0);
  const completedItems = summedTotal > 0 ? summedCompleted : (stats?.completedItems ?? 0);
  const totalItems = summedTotal > 0 ? summedTotal : (stats?.totalItems ?? 0);
  const activeCourses = displayCourses.filter((c: any) => c.progress < 100).length;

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

      <LearningConsistencyCalendar courseNames={courseNames} />

      {isLoading && displayCourses.length === 0 ? (
        <AnalyticsSkeleton />
      ) : displayCourses.length === 0 ? (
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
            <VelocityCard courses={displayCourses} />
            <ContentMixCard mix={contentMix} />
            <QuizPerformanceCard courses={displayCourses} average={avgQuiz} />
          </div>

          {/* Per-course breakdown */}
          <CourseBreakdownTable courses={displayCourses} />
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

import React from "react";
import { useLearningGaps, useRecommendations } from "@/hooks/use-concept-gap";
import { Brain, AlertTriangle, CheckCircle2, TrendingUp, BookOpen, MessageSquare, Lightbulb } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";

interface Props {
  courseId: string;
  courseVersionId: string;
}

export const LearningGapDashboardWidget: React.FC<Props> = ({ courseId, courseVersionId }) => {
  const { data: gapReport, isLoading: isGapsLoading } = useLearningGaps(courseId, courseVersionId);
  const { data: recommendations, isLoading: isRecsLoading } = useRecommendations(courseId, courseVersionId);

  if (isGapsLoading || isRecsLoading) {
    return (
      <Card className="border-indigo-100 dark:border-indigo-950 bg-gradient-to-br from-indigo-50/50 to-white dark:from-slate-900 dark:to-slate-950 shadow-sm mb-6">
        <CardContent className="p-6 text-center text-slate-500">
          <Brain className="w-8 h-8 animate-pulse text-indigo-500 mx-auto mb-2" />
          <p className="text-sm">Analyzing concept performance & learning gaps...</p>
        </CardContent>
      </Card>
    );
  }

  if (!gapReport || gapReport.totalConceptsEvaluated === 0) {
    return (
      <Card className="border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm mb-6">
        <CardContent className="p-6 text-center text-slate-500">
          <Brain className="w-8 h-8 text-indigo-400 mx-auto mb-2" />
          <h3 className="font-semibold text-slate-800 dark:text-slate-200">AI Learning Gap Analyzer</h3>
          <p className="text-xs text-slate-500 mt-1">Complete your first active quiz attempt to generate personalized concept-level gap insights & recommendations.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6 mb-6">
      {/* Overview Card */}
      <Card className="border-indigo-200/80 dark:border-indigo-900/50 bg-gradient-to-br from-indigo-50/60 via-white to-purple-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/40 shadow-sm">
        <CardHeader className="pb-3 border-b border-indigo-100/80 dark:border-indigo-900/30">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-indigo-600 text-white shadow-md shadow-indigo-500/20">
                <Brain className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
                  AI Learning Gap Analyzer
                </CardTitle>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Evaluated across {gapReport.totalConceptsEvaluated} core course concepts
                </p>
              </div>
            </div>
            <div className="text-right">
              <span className="text-xs font-medium text-slate-500 block">Overall Mastery</span>
              <span className="text-xl font-extrabold text-indigo-600 dark:text-indigo-400">
                {gapReport.overallAccuracy}%
              </span>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {/* Weak Concepts Alert */}
          {gapReport.weakConcepts.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/40">
              <div className="flex items-center gap-2 mb-2 text-amber-800 dark:text-amber-300 font-semibold text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>Need Revision ({gapReport.weakConcepts.length} Concepts Below 60%)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {gapReport.weakConcepts.map((item) => (
                  <Badge key={item.concept} variant="outline" className="bg-white/80 dark:bg-slate-900 border-amber-300 text-amber-900 dark:text-amber-200 font-medium px-2.5 py-1 text-xs">
                    {item.concept}: <span className="font-bold ml-1 text-amber-600">{item.accuracyPercentage}%</span>
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Progress List */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Concept Accuracy Breakdown</h4>
            {[...gapReport.weakConcepts, ...gapReport.improvingConcepts, ...gapReport.masteredConcepts].map((c) => {
              const isWeak = c.accuracyPercentage < 60;
              const isMastered = c.accuracyPercentage >= 80;
              return (
                <div key={c.concept} className="space-y-1">
                  <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span className="flex items-center gap-1.5">
                      {isMastered ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                      ) : isWeak ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <TrendingUp className="w-3.5 h-3.5 text-blue-500" />
                      )}
                      {c.concept}
                    </span>
                    <span className={isMastered ? "text-emerald-600 font-bold" : isWeak ? "text-amber-600 font-bold" : "text-blue-600 font-bold"}>
                      {c.accuracyPercentage}%
                    </span>
                  </div>
                  <Progress value={c.accuracyPercentage} className={`h-1.5 ${isMastered ? "[&>div]:bg-emerald-500" : isWeak ? "[&>div]:bg-amber-500" : "[&>div]:bg-blue-500"}`} />
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Recommendations Cards */}
      {recommendations && recommendations.length > 0 && (
        <Card className="border-indigo-100 dark:border-indigo-900/40 bg-white dark:bg-slate-900 shadow-sm">
          <CardHeader className="pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Lightbulb className="w-5 h-5 text-indigo-600" />
              <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Personalized AI Recommendations
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="pt-4 space-y-4">
            {recommendations.map((rec) => (
              <div key={rec.concept} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 space-y-3">
                <div className="flex justify-between items-center">
                  <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    Target Concept: {rec.concept}
                  </h4>
                  <Badge variant="secondary" className="text-xs bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    Accuracy: {rec.accuracy}%
                  </Badge>
                </div>

                {/* Recommended Lessons */}
                {rec.recommendedItems.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-500 flex items-center gap-1">
                      <BookOpen className="w-3.5 h-3.5 text-indigo-500" /> Recommended Revision Lessons:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {rec.recommendedItems.map((item) => (
                        <div key={item.itemId} className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-between">
                          <span>{item.name}</span>
                          <Badge variant="outline" className="text-[10px]">Lesson</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* AI Chatbot Prompt */}
                <div className="p-3 rounded-lg bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="text-xs text-indigo-950 dark:text-indigo-200 italic font-medium">
                      "{rec.chatbotPrompt}"
                    </span>
                  </div>
                  <Button size="sm" className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs shrink-0 shadow-sm">
                    Ask AI Chatbot
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

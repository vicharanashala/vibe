import React from "react";
import { Brain, CheckCircle2, AlertTriangle } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

interface ConceptAccuracy {
  concept: string;
  accuracy: number;
}

interface Props {
  concepts: ConceptAccuracy[];
}

export const ConceptGapSummaryCard: React.FC<Props> = ({ concepts }) => {
  if (!concepts || concepts.length === 0) return null;

  return (
    <Card className="border-indigo-100 dark:border-indigo-950 bg-gradient-to-br from-indigo-50/50 to-white dark:from-slate-900 dark:to-slate-950 shadow-sm mt-4">
      <CardHeader className="pb-3 border-b border-indigo-100/80 dark:border-indigo-900/30">
        <div className="flex items-center gap-2">
          <Brain className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Quiz Concept Accuracy Breakdown
          </CardTitle>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        {concepts.map((item) => {
          const isWeak = item.accuracy < 60;
          return (
            <div key={item.concept} className="space-y-1">
              <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  {isWeak ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                  {item.concept}
                </span>
                <span className={isWeak ? "text-amber-600 font-bold" : "text-emerald-600 font-bold"}>
                  {item.accuracy}%
                </span>
              </div>
              <Progress value={item.accuracy} className={`h-1.5 ${isWeak ? "[&>div]:bg-amber-500" : "[&>div]:bg-emerald-500"}`} />
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
};

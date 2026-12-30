import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, Target, CheckCircle2, TrendingUp, ArrowUpRight, BrainCircuit } from "lucide-react";
import {useGetLearningGaps} from "@/hooks/use-concept-gap";

interface ConceptMasteryWidgetProps {
  courseId: string;
  courseVersionId: string;
  onSelectConcept?: (concept: string) => void;
}

export const ConceptMasteryWidget: React.FC<ConceptMasteryWidgetProps> = ({
  courseId,
  courseVersionId,
  onSelectConcept,
}) => {
  const { data: gapsReport, isLoading, error } = useGetLearningGaps(courseId, courseVersionId);

  if (isLoading) {
    return (
      <Card className="border border-border/60 bg-card/80 animate-pulse">
        <CardHeader className="pb-2">
          <div className="h-5 w-40 bg-muted rounded"></div>
          <div className="h-3 w-56 bg-muted/60 rounded mt-1"></div>
        </CardHeader>
        <CardContent className="space-y-3 pt-2">
          <div className="h-10 bg-muted/30 rounded"></div>
          <div className="h-10 bg-muted/30 rounded"></div>
        </CardContent>
      </Card>
    );
  }

  if (error || !gapsReport || gapsReport.totalConceptsEvaluated === 0) {
    return (
      <Card className="border border-border/60 bg-card/80">
        <CardHeader className="pb-2">
          <div className="flex items-center space-x-2">
            <BrainCircuit className="w-5 h-5 text-primary" />
            <CardTitle className="text-lg font-bold">Concept Mastery Tracker</CardTitle>
          </div>
          <CardDescription className="text-xs">
            Complete your first quiz assessment to unlock concept-wise accuracy analytics.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  // Combine and sort concepts weakest first
  const allConcepts = [
    ...(gapsReport.weakConcepts || []),
    ...(gapsReport.improvingConcepts || []),
    ...(gapsReport.masteredConcepts || []),
  ].sort((a, b) => a.accuracyPercentage - b.accuracyPercentage);

  return (
    <Card className="border border-border/80 bg-card/95 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-lg bg-primary/10 text-primary">
              <BrainCircuit className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-lg font-bold">Weak Concepts to Review</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Historical concept accuracy sorted weakest to strongest
              </CardDescription>
            </div>
          </div>
          <div className="text-right">
            <span className="text-xl font-extrabold text-foreground">{gapsReport.overallAccuracy}%</span>
            <p className="text-[10px] text-muted-foreground uppercase font-semibold tracking-wider">Overall Accuracy</p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-1">
        {/* Concept Progress Bars */}
        <div className="space-y-3">
          {allConcepts.map((item) => {
            const isWeak = item.accuracyPercentage < 60;
            const isImproving = item.accuracyPercentage >= 60 && item.accuracyPercentage < 80;
            const isMastered = item.accuracyPercentage >= 80;

            return (
              <div key={item.concept} className="space-y-1.5 p-2.5 rounded-lg border border-border/40 bg-muted/20">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-2">
                    {isWeak && <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0" />}
                    {isImproving && <TrendingUp className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                    {isMastered && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                    <span className="font-semibold text-foreground">{item.concept}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Badge
                      variant={isWeak ? "destructive" : isImproving ? "outline" : "secondary"}
                      className={`text-[10px] px-1.5 py-0 font-mono ${
                        isImproving ? "border-amber-500/40 text-amber-600 bg-amber-500/10" : ""
                      }`}
                    >
                      {Math.round(item.accuracyPercentage)}%
                    </Badge>
                    {onSelectConcept && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => onSelectConcept(item.concept)}
                        className="h-5 w-5 text-muted-foreground hover:text-foreground"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Progress Bar with 60% threshold marker */}
                <div className="relative pt-1">
                  <Progress
                    value={item.accuracyPercentage}
                    className={`h-2.5 rounded-full ${
                      isWeak
                        ? "[&>div]:bg-destructive"
                        : isImproving
                        ? "[&>div]:bg-amber-500"
                        : "[&>div]:bg-emerald-500"
                    }`}
                  />
                  {/* Visual 60% threshold indicator */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-foreground/30 z-10"
                    style={{ left: "60%" }}
                    title="60% Pass Threshold"
                  />
                </div>
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>{item.totalCorrect} / {item.totalAttempted} Questions Correct</span>
                  <span>Target: 60%+</span>
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
};

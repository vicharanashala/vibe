import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { BookOpen, AlertTriangle, Sparkles, HelpCircle, ArrowRight, CheckCircle2, MessageSquare, Video } from "lucide-react";
import { useGetRecommendations } from "@/hooks/hooks";
import { AiAssistantModal } from "@/components/ai/AiAssistantModal";

interface RecommendationCardProps {
  courseId: string;
  versionId: string;
  onNavigateToLesson?: (itemId: string) => void;
  onOpenChatbotPrompt?: (prompt: string) => void;
}

export const RecommendationCard: React.FC<RecommendationCardProps> = ({
  courseId,
  versionId,
  onNavigateToLesson,
  onOpenChatbotPrompt,
}) => {
  const { data: recommendations, isLoading, error } = useGetRecommendations(courseId, versionId);
  const [activePrompt, setActivePrompt] = useState<string | null>(null);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);

  if (isLoading) {
    return (
      <Card className="border-2 border-primary/20 bg-card/50 backdrop-blur-sm animate-pulse">
        <CardHeader className="pb-3">
          <div className="h-6 w-48 bg-muted rounded mb-2"></div>
          <div className="h-4 w-64 bg-muted/60 rounded"></div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="h-16 bg-muted/40 rounded-lg"></div>
          <div className="h-24 bg-muted/30 rounded-lg"></div>
        </CardContent>
      </Card>
    );
  }

  if (error || !recommendations) {
    return null; // Fail silently or show clean state without breaking modal
  }

  if (recommendations.length === 0) {
    return (
      <Card className="border-2 border-emerald-500/30 bg-emerald-500/5">
        <CardContent className="p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto text-emerald-600">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h4 className="text-lg font-bold text-foreground">No Weak Areas Identified!</h4>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            Great job! You achieved high accuracy across all evaluated concepts for this assessment.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-2 border-amber-500/30 bg-gradient-to-br from-amber-500/5 via-card to-background shadow-md">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-xl font-bold">Personalized Learning Insights</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Targeted review material based on your concept accuracy
              </CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10">
            {recommendations.length} Concept{recommendations.length > 1 ? 's' : ''} Needs Review
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 pt-2">
        {recommendations.map((rec, index) => (
          <div
            key={`${rec.concept}-${index}`}
            className="p-4 rounded-xl border border-border/60 bg-card/80 space-y-4"
          >
            {/* Concept Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span className="font-semibold text-foreground text-base">{rec.concept}</span>
              </div>
              <Badge variant="destructive" className="font-mono text-xs">
                {Math.round(rec.accuracy)}% Accuracy — Weak Area
              </Badge>
            </div>

            {/* Recommended Lessons/Videos */}
            {rec.recommendedItems && rec.recommendedItems.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-primary" />
                  Recommended Review Material
                </span>
                <div className="grid gap-2">
                  {rec.recommendedItems.map((item) => (
                    <div
                      key={item.itemId}
                      className="flex items-center justify-between p-2.5 rounded-lg border border-border/40 bg-muted/30 hover:bg-muted/60 transition-colors"
                    >
                      <div className="space-y-0.5">
                        <p className="text-xs font-medium text-foreground">{item.name}</p>
                        {item.description && (
                          <p className="text-[11px] text-muted-foreground">{item.description}</p>
                        )}
                      </div>
                      {onNavigateToLesson && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onNavigateToLesson(item.itemId)}
                          className="h-7 text-xs gap-1 text-primary hover:text-primary"
                        >
                          Review <ArrowRight className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Suggested FAQs */}
            {rec.suggestedFaqs && rec.suggestedFaqs.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-amber-500" />
                  Frequently Asked Questions
                </span>
                <Accordion type="single" collapsible className="w-full">
                  {rec.suggestedFaqs.map((faq, fIdx) => (
                    <AccordionItem key={fIdx} value={`faq-${index}-${fIdx}`} className="border-b-0">
                      <AccordionTrigger className="py-2 text-xs font-medium hover:no-underline">
                        {faq.question}
                      </AccordionTrigger>
                      <AccordionContent className="text-xs text-muted-foreground bg-muted/20 p-2.5 rounded-lg mt-1">
                        {faq.answer}
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              </div>
            )}

            {/* Chatbot Prompt Shortcut */}
            {rec.chatbotPrompt && (
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-primary/5 border border-primary/20">
                <div className="flex items-center space-x-2 text-xs text-foreground font-medium">
                  <MessageSquare className="w-4 h-4 text-primary shrink-0" />
                  <span className="truncate italic">"{rec.chatbotPrompt}"</span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (onOpenChatbotPrompt) {
                      onOpenChatbotPrompt(rec.chatbotPrompt);
                    }
                    setActivePrompt(rec.chatbotPrompt);
                    setIsAiModalOpen(true);
                  }}
                  className="h-7 text-xs border-primary/30 text-primary hover:bg-primary/10 shrink-0 ml-2"
                >
                  Ask AI Assistant
                </Button>
              </div>
            )}
          </div>
        ))}
      </CardContent>

      {/* AI Assistant Chat Modal */}
      <AiAssistantModal
        isOpen={isAiModalOpen}
        onOpenChange={setIsAiModalOpen}
        courseId={courseId}
        courseVersionId={versionId}
        initialPrompt={activePrompt || undefined}
      />
    </Card>
  );
};

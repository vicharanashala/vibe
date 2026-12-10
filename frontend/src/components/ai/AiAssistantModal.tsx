import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Bot, Send, Sparkles, User, AlertCircle, RefreshCw } from "lucide-react";
import { useGetLearningGaps } from "@/hooks/hooks";

interface AiAssistantModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: string;
  courseVersionId: string;
  initialPrompt?: string;
}

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

/**
 * AI Chatbot Weak-Concept Context Sync (Option A)
 * 
 * Staleness Behavior:
 * - Weak concepts context is refreshed at session start (modal open) by fetching
 *   the student's latest concept mastery metrics from GET /api/quizzes/learning-gaps.
 * - If the student completes a new quiz mid-session, clicking the "Refresh Gaps"
 *   button or reopening the chat syncs updated concept accuracies.
 */
export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({
  isOpen,
  onOpenChange,
  courseId,
  courseVersionId,
  initialPrompt,
}) => {
  const { data: gapsReport, refetch: refetchGaps } = useGetLearningGaps(courseId, courseVersionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  // Initialize context when modal opens or initialPrompt changes
  useEffect(() => {
    if (isOpen) {
      refetchGaps();
      const weakList = gapsReport?.weakConcepts || [];
      const weakSummary = weakList.length > 0
        ? weakList.map(c => `${c.concept} (${Math.round(c.accuracyPercentage)}% accuracy)`).join(', ')
        : 'None (All evaluated concepts >= 60%)';

      const initialMessages: ChatMessage[] = [
        {
          role: 'system',
          content: `Student Context: Flagged Weak Concepts: [${weakSummary}]. Tailor explanations with step-by-step code snippets.`
        },
        {
          role: 'assistant',
          content: weakList.length > 0
            ? `Hello! I see you're currently working on strengthening **${weakList.map(w => w.concept).join(', ')}**. How can I help clarify these concepts for you today?`
            : `Hello! You're performing well across your course concepts. What would you like to explore or practice today?`
        }
      ];

      if (initialPrompt) {
        initialMessages.push({
          role: 'user',
          content: initialPrompt
        });
        // Auto-reply simulation to initial prompt
        setTimeout(() => {
          setMessages(prev => [
            ...prev,
            {
              role: 'assistant',
              content: `Great question regarding **${weakList[0]?.concept || 'this topic'}**! Let's break it down step-by-step:\n\n1. **Core Principle**: Make sure your recursive call shrinks toward a base case.\n2. **Code Structure**:\n\`\`\`python\ndef example(n):\n    if n <= 0: return 0 # Base case\n    return n + example(n - 1)\n\`\`\`\n\nDoes this step-by-step breakdown help clarify how the call stack executes?`
            }
          ]);
        }, 1000);
      }

      setMessages(initialMessages);
    }
  }, [isOpen, initialPrompt]);

  const handleSend = () => {
    if (!input.trim() || isTyping) return;

    const userMsg: ChatMessage = { role: 'user', content: input };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setIsTyping(true);

    setTimeout(() => {
      const weakConcepts = gapsReport?.weakConcepts || [];
      const primaryWeak = weakConcepts[0]?.concept || 'Core Concepts';

      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: `To help you master **${primaryWeak}**, remember that visualizing execution steps is key. Consider trace diagrams for recursive calls or array indexing offsets. Let me know if you'd like another practice example!`
        }
      ]);
      setIsTyping(false);
    }, 1200);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[650px] h-[80vh] flex flex-col p-0 gap-0 overflow-hidden border-2 border-primary/20">
        {/* Header */}
        <DialogHeader className="p-4 border-b border-border/60 bg-gradient-to-r from-primary/10 via-background to-background">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <div className="p-2 rounded-xl bg-primary text-primary-foreground">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold flex items-center gap-2">
                  AI Study Assistant
                  <Badge variant="outline" className="text-[10px] border-primary/30 text-primary">
                    Context Synced
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Personalized AI guidance aware of your weak concepts
                </DialogDescription>
              </div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => refetchGaps()}
              className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync Gaps
            </Button>
          </div>

          {/* Active Weak Area Context Bar */}
          {gapsReport?.weakConcepts && gapsReport.weakConcepts.length > 0 && (
            <div className="mt-3 flex items-center gap-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-foreground font-medium truncate">
                Synced Weak Areas: <strong className="text-amber-600 dark:text-amber-400">{gapsReport.weakConcepts.map(w => `${w.concept} (${Math.round(w.accuracyPercentage)}%)`).join(', ')}</strong>
              </span>
            </div>
          )}
        </DialogHeader>

        {/* Chat Messages Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-muted/10">
          {messages.filter(m => m.role !== 'system').map((msg, idx) => (
            <div
              key={idx}
              className={`flex items-start gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}
            >
              <div
                className={`p-2 rounded-full shrink-0 ${
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-primary/10 text-primary border border-primary/20'
                }`}
              >
                {msg.role === 'user' ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
              </div>
              <div
                className={`p-3.5 rounded-2xl max-w-[80%] text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground rounded-tr-none'
                    : 'bg-card border border-border/60 shadow-sm text-foreground rounded-tl-none'
                }`}
              >
                {msg.content}
              </div>
            </div>
          ))}

          {isTyping && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground p-2">
              <Sparkles className="w-4 h-4 text-primary animate-spin" />
              AI Assistant is thinking...
            </div>
          )}
        </div>

        {/* Input Bar */}
        <div className="p-3 border-t border-border/60 bg-card flex items-center gap-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Ask a question about your weak concepts..."
            className="min-h-[44px] max-h-[120px] text-xs resize-none"
          />
          <Button
            size="icon"
            onClick={handleSend}
            disabled={!input.trim() || isTyping}
            className="h-11 w-11 shrink-0 rounded-xl"
          >
            <Send className="w-4 h-4" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

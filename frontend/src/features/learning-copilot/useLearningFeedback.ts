import { useCallback, useEffect, useState } from "react";

export const LEARNING_FEEDBACK_CATEGORIES = [
  "Content clarity",
  "Difficulty",
  "Learning pace",
  "Recommendations",
  "Something else",
] as const;

export type LearningFeedbackCategory = (typeof LEARNING_FEEDBACK_CATEGORIES)[number];

export interface LearningFeedbackEntry {
  id: string;
  category: LearningFeedbackCategory;
  rating: number;
  details: string;
  createdAt: string;
  storageNote: "This device";
}

const STORAGE_KEY = "vibe.learning-copilot.feedback.v1";
const MAX_ENTRIES = 20;

function readFeedback(): LearningFeedbackEntry[] {
  if (typeof window === "undefined") return [];

  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is LearningFeedbackEntry => {
      if (!entry || typeof entry !== "object") return false;
      const candidate = entry as Partial<LearningFeedbackEntry>;
      return (
        typeof candidate.id === "string" &&
        typeof candidate.category === "string" &&
        typeof candidate.rating === "number" &&
        typeof candidate.details === "string" &&
        typeof candidate.createdAt === "string"
      );
    });
  } catch {
    return [];
  }
}

function persistFeedback(entries: LearningFeedbackEntry[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
}

export function useLearningFeedback() {
  const [entries, setEntries] = useState<LearningFeedbackEntry[]>([]);

  useEffect(() => {
    setEntries(readFeedback());
  }, []);

  const addFeedback = useCallback((feedback: Omit<LearningFeedbackEntry, "id" | "createdAt" | "storageNote">) => {
    const nextEntry: LearningFeedbackEntry = {
      ...feedback,
      id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`,
      createdAt: new Date().toISOString(),
      storageNote: "This device",
    };

    setEntries((current) => {
      const next = [nextEntry, ...current].slice(0, MAX_ENTRIES);
      persistFeedback(next);
      return next;
    });
  }, []);

  return { entries, addFeedback };
}

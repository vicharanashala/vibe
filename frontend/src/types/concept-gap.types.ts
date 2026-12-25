export interface IUserConceptMastery {
  _id?: string;
  userId: string;
  courseId: string;
  courseVersionId: string;
  concept: string;
  totalAttempted: number;
  totalCorrect: number;
  accuracyPercentage: number;
  lastAssessedAt: string;
}

export interface ILearningGapReport {
  overallAccuracy: number;
  weakConcepts: IUserConceptMastery[];
  improvingConcepts: IUserConceptMastery[];
  masteredConcepts: IUserConceptMastery[];
  totalConceptsEvaluated: number;
}

export interface IRecommendation {
  concept: string;
  accuracy: number;
  recommendedItems: {
    itemId: string;
    name: string;
    type: string;
    description?: string;
  }[];
  suggestedFaqs: {
    question: string;
    answer: string;
  }[];
  chatbotPrompt: string;
}

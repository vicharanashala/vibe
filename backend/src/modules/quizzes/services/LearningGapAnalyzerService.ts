import {injectable, inject} from 'inversify';
import {QUIZZES_TYPES} from '#root/modules/quizzes/types.js';
import {AttemptRepository} from '#quizzes/repositories/providers/mongodb/AttemptRepository.js';
import {QuestionRepository} from '#quizzes/repositories/providers/mongodb/QuestionRepository.js';
import {ConceptMasteryRepository} from '#quizzes/repositories/providers/mongodb/ConceptMasteryRepository.js';
import {SubmissionRepository} from '#quizzes/repositories/providers/mongodb/SubmissionRepository.js';
import {ICourseRepository} from '#shared/database/interfaces/ICourseRepository.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {IUserConceptMastery} from '#shared/interfaces/quiz.js';
import {aiConfig} from '#root/config/ai.js';
import {Anthropic} from '@anthropic-ai/sdk';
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

@injectable()
class LearningGapAnalyzerService {
  constructor(
    @inject(QUIZZES_TYPES.AttemptRepo)
    private attemptRepo: AttemptRepository,
    @inject(QUIZZES_TYPES.QuestionRepo)
    private questionRepo: QuestionRepository,
    @inject(QUIZZES_TYPES.SubmissionRepo)
    private submissionRepo: SubmissionRepository,
    @inject(QUIZZES_TYPES.ConceptMasteryRepo)
    private conceptMasteryRepo: ConceptMasteryRepository,
    @inject(GLOBAL_TYPES.CourseRepo)
    private courseRepo: ICourseRepository,
  ) {}

  async processQuizAttempt(
    attemptId: string,
    quizId: string,
    courseId: string,
    courseVersionId: string,
  ): Promise<void> {
    const attempt = await this.attemptRepo.getById(attemptId, quizId);
    if (!attempt) return;

    const submission = await this.submissionRepo.get(quizId, attempt.userId.toString(), attemptId);
    if (!submission || !submission.gradingResult || !submission.gradingResult.overallFeedback) return;

    const conceptStats: Record<string, {attempted: number; correct: number}> = {};

    for (const feedback of submission.gradingResult.overallFeedback) {
      if (!feedback.questionId) continue;
      const question = await this.questionRepo.getById(feedback.questionId.toString());
      if (!question || !question.concepts || question.concepts.length === 0) continue;

      const isCorrect = feedback.status === 'CORRECT' || (feedback.score ?? 0) > 0;

      for (const concept of question.concepts) {
        if (!conceptStats[concept]) {
          conceptStats[concept] = {attempted: 0, correct: 0};
        }
        conceptStats[concept].attempted += 1;
        if (isCorrect) {
          conceptStats[concept].correct += 1;
        }
      }
    }

    for (const [concept, stats] of Object.entries(conceptStats)) {
      await this.conceptMasteryRepo.upsertMastery(
        attempt.userId.toString(),
        courseId,
        courseVersionId,
        concept,
        stats.attempted,
        stats.correct,
      );
    }
  }

  async getStudentConceptGaps(
    userId: string,
    courseId: string,
    courseVersionId: string,
  ): Promise<ILearningGapReport> {
    const masteryList = await this.conceptMasteryRepo.getStudentConceptMastery(
      userId,
      courseId,
      courseVersionId,
    );

    const weakConcepts = masteryList.filter(c => c.accuracyPercentage < 60);
    const improvingConcepts = masteryList.filter(
      c => c.accuracyPercentage >= 60 && c.accuracyPercentage < 80,
    );
    const masteredConcepts = masteryList.filter(c => c.accuracyPercentage >= 80);

    const totalQuestions = masteryList.reduce((sum, c) => sum + c.totalAttempted, 0);
    const totalCorrect = masteryList.reduce((sum, c) => sum + c.totalCorrect, 0);
    const overallAccuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

    return {
      overallAccuracy,
      weakConcepts,
      improvingConcepts,
      masteredConcepts,
      totalConceptsEvaluated: masteryList.length,
    };
  }

  async getPersonalizedRecommendations(
    userId: string,
    courseId: string,
    courseVersionId: string,
  ): Promise<IRecommendation[]> {
    const gaps = await this.getStudentConceptGaps(userId, courseId, courseVersionId);
    const courseVersion = await this.courseRepo.readVersion(courseVersionId);

    const recommendations: IRecommendation[] = [];
    const weakConcepts = gaps.weakConcepts.map(w => w.concept);
    
    let dynamicRecommendations: Record<string, { suggestedFaqs: any[], chatbotPrompt: string }> = {};

    if (weakConcepts.length > 0) {
      try {
        const ANTHROPIC_CRED = aiConfig.ANTHROPIC_CRED;
        const ANTHROPIC_MODEL = aiConfig.ANTHROPIC_MODEL;

        if (ANTHROPIC_CRED) {
          const anthropic = new Anthropic({
            apiKey: ANTHROPIC_CRED,
          });

          const prompt = `
          You are an expert tutor. A student is struggling with the following concepts: ${JSON.stringify(weakConcepts)}.
          For each concept, generate:
          1. Two helpful FAQs that address common misconceptions or core principles.
          2. One engaging prompt that the student can copy and paste into an AI Chatbot to learn more.
          
          Return ONLY a JSON object with this EXACT structure:
          {
            "recommendations": [
              {
                "concept": "Concept Name",
                "suggestedFaqs": [
                  {
                    "question": "Question text",
                    "answer": "Answer text"
                  }
                ],
                "chatbotPrompt": "Prompt text"
              }
            ]
          }
          `;

          const response = await anthropic.messages.create({
            model: ANTHROPIC_MODEL,
            max_tokens: 2000,
            temperature: 0.2,
            messages: [
              {
                role: 'user',
                content: [{ type: 'text', text: prompt }],
              },
            ],
          });

          const finalOutput = response.content?.map(c => ('text' in c ? c.text : '')).join('') ?? '';
          let cleanedOutput = finalOutput.replace(/```json|```/gi, '').trim();
          const parsed = JSON.parse(cleanedOutput);

          if (parsed.recommendations && Array.isArray(parsed.recommendations)) {
            for (const rec of parsed.recommendations) {
              dynamicRecommendations[rec.concept] = {
                suggestedFaqs: rec.suggestedFaqs,
                chatbotPrompt: rec.chatbotPrompt
              };
            }
          }
        }
      } catch (error) {
        console.error("Failed to generate dynamic recommendations from Anthropic:", error);
      }
    }

    for (const weak of gaps.weakConcepts) {
      const itemsList: {itemId: string; name: string; type: string; description?: string}[] = [];

      if (courseVersion && courseVersion.modules) {
        for (const mod of courseVersion.modules) {
          if (!mod.sections) continue;
          for (const sec of mod.sections) {
            if (sec.name.toLowerCase().includes(weak.concept.toLowerCase())) {
              itemsList.push({
                itemId: sec.sectionId.toString(),
                name: sec.name,
                type: 'lesson',
                description: `Review lesson on ${sec.name}`,
              });
            }
          }
        }
      }

      const dynamicRec = dynamicRecommendations[weak.concept];

      recommendations.push({
        concept: weak.concept,
        accuracy: weak.accuracyPercentage,
        recommendedItems: itemsList.slice(0, 3),
        suggestedFaqs: dynamicRec?.suggestedFaqs || [
          {
            question: `What are the core principles of ${weak.concept}?`,
            answer: `Review the foundational rules and examples of ${weak.concept} in your course notes.`,
          },
          {
            question: `How do I avoid common mistakes in ${weak.concept}?`,
            answer: `Pay special attention to edge cases and boundary conditions when working with ${weak.concept}.`,
          },
        ],
        chatbotPrompt: dynamicRec?.chatbotPrompt || `Explain ${weak.concept} step-by-step with simple Python code examples.`,
      });
    }

    return recommendations;
  }
}

export {LearningGapAnalyzerService};

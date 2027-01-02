import {injectable, inject} from 'inversify';
import {QUIZZES_TYPES} from '#root/modules/quizzes/types.js';
import {AttemptRepository} from '#quizzes/repositories/providers/mongodb/AttemptRepository.js';
import {QuestionRepository} from '#quizzes/repositories/providers/mongodb/QuestionRepository.js';
import {ConceptMasteryRepository} from '#quizzes/repositories/providers/mongodb/ConceptMasteryRepository.js';
import {SubmissionRepository} from '#quizzes/repositories/providers/mongodb/SubmissionRepository.js';
import {ICourseRepository} from '#shared/database/interfaces/ICourseRepository.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {IUserConceptMastery} from '#shared/interfaces/quiz.js';
import {normalizeConcepts} from '#quizzes/utils/functions/normalizeConcepts.js';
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
    if (!submission._id) return;

    const claimed = await this.submissionRepo.claimConceptMastery(submission._id.toString());
    if (!claimed) return;

    const conceptStats: Record<string, {attempted: number; correct: number}> = {};

    try {
      for (const feedback of submission.gradingResult.overallFeedback) {
        if (!feedback.questionId) continue;
        let concepts = normalizeConcepts(feedback.concepts);
        let question = null;
        if (concepts.length === 0) {
          question = await this.questionRepo.getById(feedback.questionId.toString());
          concepts = normalizeConcepts(question?.concepts);
        }
        if (concepts.length === 0) continue;

        const points = feedback.points ?? question?.points ?? 0;
        const score = feedback.score ?? 0;
        const correctness =
          feedback.status === 'CORRECT'
            ? 1
            : points > 0
              ? Math.min(Math.max(score / points, 0), 1)
              : 0;

        for (const concept of concepts) {
          if (!conceptStats[concept]) {
            conceptStats[concept] = {attempted: 0, correct: 0};
          }
          conceptStats[concept].attempted += 1;
          conceptStats[concept].correct += correctness;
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
      await this.submissionRepo.completeConceptMastery(submission._id.toString());
    } catch (error) {
      await this.submissionRepo.resetConceptMasteryClaim(submission._id.toString());
      throw error;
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

      recommendations.push({
        concept: weak.concept,
        accuracy: weak.accuracyPercentage,
        recommendedItems: itemsList.slice(0, 3),
        suggestedFaqs: [
          {
            question: `What are the core principles of ${weak.concept}?`,
            answer: `Review the foundational rules and examples of ${weak.concept} in your course notes.`,
          },
          {
            question: `How do I avoid common mistakes in ${weak.concept}?`,
            answer: `Pay special attention to edge cases and boundary conditions when working with ${weak.concept}.`,
          },
        ],
        chatbotPrompt: `Explain ${weak.concept} step-by-step with simple examples and a practice exercise.`,
      });
    }

    return recommendations;
  }
}

export {LearningGapAnalyzerService};

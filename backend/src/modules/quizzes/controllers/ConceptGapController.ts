import {
  Get,
  HttpCode,
  Params,
  Authorized,
  Controller,
} from 'routing-controllers';
import {OpenAPI, ResponseSchema} from 'routing-controllers-openapi';
import {Ability} from '#root/shared/functions/AbilityDecorator.js';
import {getAttemptAbility} from '../abilities/attemptAbilities.js';
import {injectable, inject} from 'inversify';
import {QUIZZES_TYPES} from '#quizzes/types.js';
import {
  LearningGapAnalyzerService,
  ILearningGapReport,
  IRecommendation,
} from '../services/LearningGapAnalyzerService.js';
import {IsMongoId, IsNotEmpty} from 'class-validator';

class CourseGapParams {
  @IsMongoId()
  @IsNotEmpty()
  courseId: string;

  @IsMongoId()
  @IsNotEmpty()
  courseVersionId: string;
}

@OpenAPI({
  tags: ['Learning Gap Analyzer'],
})
@injectable()
@Controller('/quizzes/learning-gaps')
class ConceptGapController {
  constructor(
    @inject(QUIZZES_TYPES.LearningGapAnalyzerService)
    private readonly learningGapAnalyzerService: LearningGapAnalyzerService,
  ) {}

  @OpenAPI({
    summary: 'Get student concept gaps and mastery report',
    description:
      'Calculates concept-wise accuracy, identifying weak, improving, and mastered concepts for a student in a course version.',
  })
  @Authorized()
  @Get('/:courseId/:courseVersionId')
  @HttpCode(200)
  async getLearningGaps(
    @Params() params: CourseGapParams,
    @Ability(getAttemptAbility) {user},
  ): Promise<ILearningGapReport> {
    const userId = user._id.toString();
    return await this.learningGapAnalyzerService.getStudentConceptGaps(
      userId,
      params.courseId,
      params.courseVersionId,
    );
  }

  @OpenAPI({
    summary: 'Get personalized study recommendations based on concept gaps',
    description:
      'Returns recommended lessons, practice questions, FAQs, and chatbot prompts for concepts where student accuracy is below 60%.',
  })
  @Authorized()
  @Get('/:courseId/:courseVersionId/recommendations')
  @HttpCode(200)
  async getRecommendations(
    @Params() params: CourseGapParams,
    @Ability(getAttemptAbility) {user},
  ): Promise<IRecommendation[]> {
    const userId = user._id.toString();
    return await this.learningGapAnalyzerService.getPersonalizedRecommendations(
      userId,
      params.courseId,
      params.courseVersionId,
    );
  }
}

export {ConceptGapController};

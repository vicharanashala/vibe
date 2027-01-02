import {
  Authorized,
  Body,
  HttpCode,
  JsonController,
  Params,
  Post,
  UseBefore,
} from 'routing-controllers';
import {OpenAPI, ResponseSchema} from 'routing-controllers-openapi';
import {injectable, inject} from 'inversify';
import type {Request} from 'express';
import {Ability} from '#root/shared/functions/AbilityDecorator.js';
import {getAttemptAbility} from '../abilities/attemptAbilities.js';
import {BadRequestErrorResponse} from '#root/shared/index.js';
import {createRateLimiter} from '#root/shared/middleware/rateLimiter.js';
import {QUIZZES_TYPES} from '../types.js';
import {PracticeService} from '../services/PracticeService.js';
import {
  PracticeQuizParams,
  StartPracticeBody,
  StartPracticeResponse,
  SubmitPracticeBody,
  SubmitPracticeParams,
} from '../classes/validators/PracticeValidators.js';
import {
  AttemptNotFoundErrorResponse,
  SubmitAttemptResponse,
} from '../classes/validators/QuizValidator.js';

/**
 * Practice starts per caller (by their bearer token, else IP). Starting is
 * cheap but stores a row; 30 a minute is far above real use.
 */
export const practiceStartLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  message: {
    status: 429,
    error: 'Too many practice attempts started, please try again shortly.',
  },
  keyGenerator: (req: Request) =>
    req.headers.authorization?.split(' ')[1] ?? req.ip ?? 'unknown',
});

@OpenAPI({tags: ['Quiz Practice']})
@injectable()
@JsonController('/quizzes')
export class PracticeController {
  constructor(
    @inject(QUIZZES_TYPES.PracticeService)
    private readonly practiceService: PracticeService,
  ) {}

  @OpenAPI({
    summary: 'Start a study-mode practice attempt',
    description: `Draws the quiz's questions as a strict attempt would, for practice in study mode. Never uses or changes strict attempts, deadlines or progress. Refused with STUDY_MODE_DISABLED where study mode is off, CONTENT_LOCKED when locked, 404 when the quiz isn't in the course version.<br/>
Accessible to:
- Anyone enrolled in the course version.`,
  })
  @Authorized()
  @Post('/:quizId/practice')
  @UseBefore(practiceStartLimiter)
  @HttpCode(200)
  @ResponseSchema(StartPracticeResponse, {
    description: 'Practice attempt started',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request',
    statusCode: 400,
  })
  @ResponseSchema(AttemptNotFoundErrorResponse, {
    description: 'Quiz not found in this course version',
    statusCode: 404,
  })
  async start(
    @Params() params: PracticeQuizParams,
    @Body() body: StartPracticeBody,
    @Ability(getAttemptAbility) {user},
  ) {
    return this.practiceService.start(
      user._id.toString(),
      params.quizId,
      body.courseId,
      body.versionId,
    );
  }

  @OpenAPI({
    summary: 'Submit a study-mode practice attempt',
    description: `Grades the practice attempt like a strict attempt and returns the result exactly as the quiz's own after-submission settings allow. Submitting again returns the first result; 410 once the attempt is over 24 hours old. Stores a study result for students only, never a strict submission.<br/>
Accessible to:
- The student who started it.`,
  })
  @Authorized()
  @Post('/:quizId/practice/:practiceId/submit')
  @HttpCode(200)
  @ResponseSchema(SubmitAttemptResponse, {
    description: 'Practice attempt graded',
  })
  @ResponseSchema(BadRequestErrorResponse, {
    description: 'Bad Request',
    statusCode: 400,
  })
  @ResponseSchema(AttemptNotFoundErrorResponse, {
    description: 'Practice attempt not found',
    statusCode: 404,
  })
  async submit(
    @Params() params: SubmitPracticeParams,
    @Body() body: SubmitPracticeBody,
    @Ability(getAttemptAbility) {user},
  ) {
    return this.practiceService.submit(
      user._id.toString(),
      params.quizId,
      params.practiceId,
      body.answers ?? [],
    );
  }
}

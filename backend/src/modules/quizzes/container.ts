import {ContainerModule} from 'inversify';
import {
  AttemptController,
  QuestionBankController,
  QuestionController,
  QuizController,
  ConceptGapController,
} from './controllers/index.js';
import {
  AttemptRepository,
  QuizRepository,
  SubmissionRepository,
  UserQuizMetricsRepository,
  QuestionBankRepository,
  QuestionRepository,
  ConceptMasteryRepository,
} from './repositories/index.js';
import {
  AttemptService,
  QuestionBankService,
  QuizService,
  LearningGapAnalyzerService,
} from './services/index.js';
import {QUIZZES_TYPES} from './types.js';
import {QuestionService} from './services/QuestionService.js';
import {FeedbackRepository} from './repositories/providers/mongodb/FeedbackRepository.js';
import {PracticeAttemptRepository} from './repositories/providers/mongodb/PracticeAttemptRepository.js';
import {PracticeService} from './services/PracticeService.js';
import {PracticeController} from './controllers/PracticeController.js';

export const quizzesContainerModule = new ContainerModule(options => {
  // Repositories
  options
    .bind(QUIZZES_TYPES.AttemptRepo)
    .to(AttemptRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.FeedbackRepo)
    .to(FeedbackRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.QuestionRepo)
    .to(QuestionRepository)
    .inSingletonScope();
  options.bind(QUIZZES_TYPES.QuizRepo).to(QuizRepository).inSingletonScope();
  options
    .bind(QUIZZES_TYPES.SubmissionRepo)
    .to(SubmissionRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.UserQuizMetricsRepo)
    .to(UserQuizMetricsRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.QuestionBankRepo)
    .to(QuestionBankRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.ConceptMasteryRepo)
    .to(ConceptMasteryRepository)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.PracticeAttemptRepo)
    .to(PracticeAttemptRepository)
    .inSingletonScope();

  // Services
  options
    .bind(QUIZZES_TYPES.PracticeService)
    .to(PracticeService)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.QuestionService)
    .to(QuestionService)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.QuestionBankService)
    .to(QuestionBankService)
    .inSingletonScope();
  options
    .bind(QUIZZES_TYPES.AttemptService)
    .to(AttemptService)
    .inSingletonScope();
  options.bind(QUIZZES_TYPES.QuizService).to(QuizService).inSingletonScope();
  options
    .bind(QUIZZES_TYPES.LearningGapAnalyzerService)
    .to(LearningGapAnalyzerService)
    .inSingletonScope();

  // Controllers
  options.bind(QuestionController).toSelf().inSingletonScope();
  options.bind(QuestionBankController).toSelf().inSingletonScope();
  options.bind(AttemptController).toSelf().inSingletonScope();
  options.bind(QuizController).toSelf().inSingletonScope();
  options.bind(ConceptGapController).toSelf().inSingletonScope();
  options.bind(PracticeController).toSelf().inSingletonScope();
});

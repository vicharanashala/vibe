

const TYPES = {
  //Controllers
  QuestionController: Symbol.for('QuestionController'),
  ConceptGapController: Symbol.for('ConceptGapController'),

  //Services
  QuestionService: Symbol.for('QuestionService'),
  AttemptService: Symbol.for('AttemptService'),
  QuestionBankService: Symbol.for('QuestionBankService'),
  QuizService: Symbol.for('QuizService'),
  ProgressService: Symbol.for('ProgressService'),
  LearningGapAnalyzerService: Symbol.for('LearningGapAnalyzerService'),
  PracticeService: Symbol.for('PracticeService'),

  //Repositories
  QuestionRepo: Symbol.for('QuestionRepo'),
  QuestionBankRepo: Symbol.for('QuestionBankRepo'),
  QuizRepo: Symbol.for('QuizRepo'),
  AttemptRepo: Symbol.for('AttemptRepo'),
  SubmissionRepo: Symbol.for('SubmissionRepo'),
  UserQuizMetricsRepo: Symbol.for('UserQuizMetricsRepo'),
  FeedbackRepo: Symbol.for('FeedbackRepo'),
  ConceptMasteryRepo: Symbol.for('ConceptMasteryRepo'),
  PracticeAttemptRepo: Symbol.for('PracticeAttemptRepo'),
};

export {TYPES as QUIZZES_TYPES};

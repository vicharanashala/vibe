import {Type} from 'class-transformer';
import {
  IsArray,
  IsMongoId,
  IsNotEmpty,
  IsObject,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import {JSONSchema} from 'class-validator-jsonschema';
import type {IQuestionAnswer} from '#quizzes/interfaces/grading.js';
import type {IQuestionRenderView} from '#quizzes/question-processing/index.js';

class PracticeQuizParams {
  @IsMongoId()
  @JSONSchema({description: 'ID of the quiz', type: 'string'})
  quizId: string;
}

class SubmitPracticeParams {
  @IsMongoId()
  @JSONSchema({description: 'ID of the quiz', type: 'string'})
  quizId: string;

  @IsMongoId()
  @JSONSchema({description: 'ID of the practice attempt', type: 'string'})
  practiceId: string;
}

class StartPracticeBody {
  @IsMongoId()
  @IsNotEmpty()
  @JSONSchema({description: 'ID of the course', type: 'string'})
  courseId: string;

  @IsMongoId()
  @IsNotEmpty()
  @JSONSchema({description: 'ID of the course version', type: 'string'})
  versionId: string;
}

class StartPracticeResponse {
  @IsMongoId()
  @JSONSchema({
    description: 'ID of the practice attempt (expires after 24 hours)',
    type: 'string',
  })
  practiceId: string;

  @IsArray()
  @JSONSchema({
    description:
      'The drawn questions without answers, exactly as a strict attempt draws them',
    type: 'array',
    items: {$ref: '#/components/schemas/QuestionRenderView'},
  })
  questionRenderViews: IQuestionRenderView[];

  @IsObject()
  @JSONSchema({
    description:
      "The quiz's details, including its show*AfterSubmission settings",
    type: 'object',
  })
  details: Record<string, unknown>;
}

class SubmitPracticeBody {
  @IsOptional()
  @IsArray()
  @ValidateNested({each: true})
  @Type(() => PracticeAnswer)
  @JSONSchema({
    description: 'Answers for the practice attempt, as for a strict attempt',
    type: 'array',
    items: {$ref: '#/components/schemas/QuestionAnswer'},
  })
  answers: IQuestionAnswer[];
}

/** Same shape as QuizValidator's QuestionAnswer, checked only for its question id. */
class PracticeAnswer {
  @IsMongoId()
  questionId: string;
}

export {
  PracticeQuizParams,
  SubmitPracticeParams,
  StartPracticeBody,
  StartPracticeResponse,
  SubmitPracticeBody,
};

export const PRACTICE_VALIDATORS = [
  PracticeQuizParams,
  SubmitPracticeParams,
  StartPracticeBody,
  StartPracticeResponse,
  SubmitPracticeBody,
];

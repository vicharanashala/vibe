import {coursesContainerModules, coursesModuleOptions} from '#courses/index.js';
import {
  useExpressServer,
  useContainer,
  RoutingControllersOptions,
} from 'routing-controllers';
import {anomaliesContainerModule} from '#root/modules/anomalies/container.js';
import {settingContainerModule} from '#root/modules/setting/container.js';
import {courseRegistrationContainerModule} from '#root/modules/courseRegistration/container.js';
import {projectsContainerModule} from '#root/modules/projects/container.js';
import {reportsContainerModule} from '#root/modules/reports/container.js';
import {hpSystemContainerModule} from '#root/modules/hpSystem/container.js';
import {ejectionPolicyContainerModule} from '#root/modules/ejectionPolicy/container.js';
import {emotionsContainerModule} from '#root/modules/emotions/container.js';
import {genAIContainerModule} from '#root/modules/genAI/container.js';
import {studentQuestionsContainerModule} from '#root/modules/studentQuestions/container.js';
import {announcementsContainerModule} from '#root/modules/announcements/container.js';
import {auditTrailsContainerModule} from '#root/modules/auditTrails/container.js';
import {GLOBAL_TYPES} from '#root/types.js';
import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import Express from 'express';
import request from 'supertest';
import {ObjectId} from 'mongodb';
import {faker} from '@faker-js/faker';
import {describe, it, expect, beforeAll, vi} from 'vitest';
import {InversifyAdapter} from '#root/inversify-adapter.js';
import {Container} from 'inversify';
import {setContainer} from '#root/bootstrap/loadModules.js';
import {CourseController} from '#courses/controllers/CourseController.js';
import {CourseVersionController} from '#courses/controllers/CourseVersionController.js';
import {ItemController} from '#courses/controllers/ItemController.js';
import {ModuleController} from '#courses/controllers/ModuleController.js';
import {SectionController} from '#courses/controllers/SectionController.js';
import {EnrollmentController} from '#root/modules/users/controllers/EnrollmentController.js';
import {ProgressController} from '#root/modules/users/controllers/ProgressController.js';
import {CourseSettingController} from '#root/modules/setting/controllers/CourseSettingController.js';
import {FirebaseAuthService} from '#root/modules/auth/services/FirebaseAuthService.js';
import {currentUserChecker} from '#root/shared/functions/currentUserChecker.js';
import {UserRepository} from '#root/shared/database/providers/mongo/repositories/UserRepository.js';
import {StudyQuizResultRepository} from '#root/shared/database/providers/mongo/repositories/StudyQuizResultRepository.js';
import {ItemType} from '#root/shared/interfaces/models.js';
import {USERS_TYPES} from '#root/modules/users/types.js';
import {QUIZZES_TYPES} from '../types.js';
import {AttemptController} from '../controllers/AttemptController.js';
import {PracticeController} from '../controllers/PracticeController.js';
import {QuizController} from '../controllers/QuizController.js';
import {QuestionController} from '../controllers/QuestionController.js';
import {QuestionBankController} from '../controllers/QuestionBankController.js';
import {PracticeService} from '../services/PracticeService.js';
import {PracticeAttemptRepository} from '../repositories/providers/mongodb/PracticeAttemptRepository.js';

const controllers: Function[] = [
  CourseController,
  CourseVersionController,
  ModuleController,
  SectionController,
  ItemController,
  EnrollmentController,
  ProgressController,
  CourseSettingController,
  AttemptController,
  PracticeController,
  QuizController,
  QuestionController,
  QuestionBankController,
];

/**
 * Study-mode practice quizzes (spec backend/practice-quizzes), their
 * separation from every strict record (design D5), the study quiz results
 * and study progress with quizzes (spec backend/study-progress), and the old
 * frontend's strict quiz flow (design D9). Same Firebase-free harness as
 * StrictMode.test.ts, on the in-memory replica set from test/globalSetup.ts.
 */
describe('Practice quizzes', () => {
  const App = Express();
  let app: any;
  let container: Container;
  let db: MongoDatabase;
  let userRepo: UserRepository;
  let registerTestUser: (token: string, id: string, roles: string) => void;

  let courseId: string;
  let versionId: string;
  let moduleId: string;
  let sectionId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    container = new Container();
    await container.load(
      ...coursesContainerModules,
      anomaliesContainerModule,
      settingContainerModule,
      courseRegistrationContainerModule,
      projectsContainerModule,
      reportsContainerModule,
      hpSystemContainerModule,
      ejectionPolicyContainerModule,
      emotionsContainerModule,
      genAIContainerModule,
      studentQuestionsContainerModule,
      announcementsContainerModule,
      auditTrailsContainerModule,
    );
    setContainer(container);
    useContainer(new InversifyAdapter(container));
    db = container.get<MongoDatabase>(GLOBAL_TYPES.Database);
    await db.connect();
    userRepo = container.get<UserRepository>(GLOBAL_TYPES.UserRepo);

    const tokenToUser = new Map<string, {_id: string; roles: string}>();
    vi.spyOn(
      FirebaseAuthService.prototype,
      'getCurrentUserFromToken',
    ).mockImplementation(async (token: string) => {
      const user = tokenToUser.get(token);
      if (!user) throw new Error(`No mocked identity for token "${token}"`);
      return user as any;
    });
    registerTestUser = (token, id, roles) =>
      tokenToUser.set(token, {_id: id, roles});

    const options: RoutingControllersOptions = {
      controllers,
      middlewares: coursesModuleOptions.middlewares,
      defaultErrorHandler: coursesModuleOptions.defaultErrorHandler,
      authorizationChecker: async action =>
        !!action.request.headers['authorization']?.split(' ')[1],
      currentUserChecker,
      validation: coursesModuleOptions.validation,
    };
    app = useExpressServer(App, options);

    const adminId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: 'Instructor',
      lastName: 'Account',
      roles: 'user',
    });
    registerTestUser('test-token', adminId, 'admin');
  }, 90000);

  const admin = (r: request.Test) =>
    r.set('Authorization', 'Bearer test-token');
  const as = (r: request.Test, token: string) =>
    r.set('Authorization', `Bearer ${token}`);
  const ok = (status: number) => (res: request.Response) => {
    if (res.status !== status) {
      throw new Error(
        `${(res as any).req.method} ${(res as any).req.path}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`,
      );
    }
  };
  /** ObjectIds in render views can arrive as raw BSON buffers. */
  const hex = (raw: any): string =>
    typeof raw === 'string'
      ? raw
      : raw?.buffer?.data
        ? Buffer.from(raw.buffer.data).toString('hex')
        : String(raw);

  async function seedCourse() {
    const course = await admin(request(app).post('/courses'))
      .send({
        name: faker.commerce.productName(),
        description: faker.commerce.productDescription(),
        versionName: 'Version one',
        versionDescription: 'First version',
      })
      .expect(ok(201));
    courseId = course.body._id.toString();
    versionId = course.body.versions[0].toString();
    const mod = await admin(
      request(app).post(`/courses/versions/${versionId}/modules`),
    )
      .send({name: 'Module', description: 'Module'})
      .expect(ok(201));
    moduleId = mod.body.version.modules[0].moduleId.toString();
    const sec = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${moduleId}/sections`,
      ),
    )
      .send({name: 'Section', description: 'Section'})
      .expect(ok(201));
    sectionId = sec.body.version.modules
      .find((m: any) => m.moduleId === moduleId)
      .sections[0].sectionId.toString();
  }

  async function addVideo(): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${moduleId}/sections/${sectionId}/items`,
      ),
    )
      .send({
        name: 'Video',
        description: 'Video',
        type: ItemType.VIDEO,
        videoDetails: {
          URL: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          startTime: '00:00:00',
          endTime: '00:05:00',
          points: 1,
        },
      })
      .expect(ok(201));
    const items = res.body.itemsGroup.items;
    return items[items.length - 1]._id.toString();
  }

  async function addBlog(): Promise<string> {
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${moduleId}/sections/${sectionId}/items`,
      ),
    )
      .send({
        name: 'Article',
        description: 'Article',
        type: ItemType.BLOG,
        blogDetails: {
          content: 'Reading',
          estimatedReadTimeInMinutes: 2,
          points: '5',
        },
      })
      .expect(ok(201));
    const items = res.body.itemsGroup.items;
    return items[items.length - 1]._id.toString();
  }

  /** value of each NAT question, by question id, so tests can answer right or wrong. */
  const answerKey = new Map<string, number>();

  async function addQuestion(value: number, parameterized = false) {
    const res = await admin(request(app).post('/quizzes/questions'))
      .send(
        parameterized
          ? {
              question: {
                text: 'What is <QParam>x</QParam> + 1?',
                type: 'NUMERIC_ANSWER_TYPE',
                points: 1,
                timeLimitSeconds: 30,
                isParameterized: true,
                parameters: [
                  {name: 'x', possibleValues: ['1', '2', '3'], type: 'number'},
                ],
                hint: 'Add one.',
                priority: 'LOW',
              },
              solution: {
                decimalPrecision: 0,
                upperLimit: 0,
                lowerLimit: 0,
                expression: 'x+1',
              },
            }
          : {
              question: {
                text: `What is ${value - 1} + 1?`,
                type: 'NUMERIC_ANSWER_TYPE',
                points: 1,
                timeLimitSeconds: 30,
                isParameterized: false,
                parameters: [],
                hint: 'Add one.',
                priority: 'LOW',
              },
              solution: {
                decimalPrecision: 0,
                upperLimit: 0,
                lowerLimit: 0,
                value,
              },
            },
      )
      .expect(ok(201));
    const id = res.body.questionId.toString();
    answerKey.set(id, value);
    return id;
  }

  async function addQuiz(
    opts: {
      questions?: number;
      draw?: number;
      parameterized?: boolean;
      maxAttempts?: number;
      deadline?: Date;
      showScore?: boolean;
      showAnswers?: boolean;
      showExplanation?: boolean;
    } = {},
  ): Promise<string> {
    const n = opts.questions ?? 5;
    const questionIds: string[] = [];
    for (let i = 0; i < n; i++) {
      questionIds.push(await addQuestion(10 + i, opts.parameterized));
    }
    const bank = await admin(request(app).post('/quizzes/question-bank'))
      .send({
        courseId,
        courseVersionId: versionId,
        questions: questionIds,
        title: 'Bank',
        description: 'Bank',
      })
      .expect(ok(200));
    const bankId = bank.body.questionBankId.toString();
    const res = await admin(
      request(app).post(
        `/courses/versions/${versionId}/modules/${moduleId}/sections/${sectionId}/items`,
      ),
    )
      .send({
        name: 'Quiz',
        description: 'Quiz',
        type: ItemType.QUIZ,
        quizDetails: {
          questionVisibility: 3,
          allowPartialGrading: true,
          allowSkip: false,
          deadline: opts.deadline ?? new Date(Date.now() + 86400000),
          allowHint: true,
          maxAttempts: opts.maxAttempts ?? 5,
          releaseTime: new Date(Date.now() - 86400000),
          quizType: 'DEADLINE',
          showCorrectAnswersAfterSubmission: opts.showAnswers ?? true,
          showExplanationAfterSubmission: opts.showExplanation ?? true,
          showScoreAfterSubmission: opts.showScore ?? true,
          approximateTimeToComplete: '00:30:00',
          passThreshold: 0.7,
        },
      })
      .expect(ok(201));
    const items = res.body.itemsGroup.items;
    const quizId = items[items.length - 1]._id.toString();
    await admin(request(app).post(`/quizzes/quiz/${quizId}/bank`))
      .send({bankId, count: opts.draw ?? n})
      .expect(ok(200));
    return quizId;
  }

  async function enroll(
    role: 'STUDENT' | 'INSTRUCTOR' = 'STUDENT',
  ): Promise<{token: string; userId: string}> {
    const userId = await userRepo.create({
      firebaseUID: faker.string.uuid(),
      email: faker.internet.email(),
      firstName: role === 'STUDENT' ? 'Student' : 'Teacher',
      lastName: 'Account',
      roles: 'user',
    });
    const token = `token-${userId}`;
    registerTestUser(token, userId, 'user');
    await admin(
      request(app).post(
        `/users/${userId}/enrollments/courses/${courseId}/versions/${versionId}`,
      ),
    )
      .send({role})
      .expect(200);
    return {token, userId};
  }

  const startPractice = (quizId: string, token: string, body?: object) =>
    as(request(app).post(`/quizzes/${quizId}/practice`), token).send(
      body ?? {courseId, versionId},
    );

  /** Answers for drawn questions, `right` of them correct. */
  async function answersFor(
    practiceOrAttempt: {questionDetails: any[]},
    right: number,
  ) {
    return practiceOrAttempt.questionDetails.map((qd: any, i: number) => {
      const qid = qd.questionId.toString();
      const value = qd.parameterMap
        ? Number(qd.parameterMap.x) + 1
        : answerKey.get(qid)!;
      return {
        questionId: qid,
        questionType: 'NUMERIC_ANSWER_TYPE',
        answer: {value: i < right ? value : value + 50},
      };
    });
  }

  async function practiceDoc(practiceId: string) {
    return (await db.getCollection('practiceAttempts')).findOne({
      _id: new ObjectId(practiceId),
    });
  }

  async function practise(quizId: string, token: string, right: number) {
    const start = await startPractice(quizId, token).expect(ok(200));
    const doc = await practiceDoc(start.body.practiceId);
    return as(
      request(app).post(
        `/quizzes/${quizId}/practice/${start.body.practiceId}/submit`,
      ),
      token,
    )
      .send({answers: await answersFor(doc as any, right)})
      .expect(ok(200));
  }

  async function strictAttempt(quizId: string, token: string, right: number) {
    const start = await as(
      request(app).post(`/quizzes/${quizId}/attempt`),
      token,
    )
      .send({})
      .expect(ok(200));
    const attemptId = hex(start.body.attemptId);
    const attempt = await (
      await db.getCollection('quiz_attempts')
    ).findOne({
      _id: new ObjectId(attemptId),
    });
    const res = await as(
      request(app).post(`/quizzes/${quizId}/attempt/${attemptId}/submit`),
      token,
    )
      .send({
        answers: await answersFor(attempt as any, right),
        courseId,
        courseVersionId: versionId,
      })
      .expect(ok(200));
    return {attemptId, result: res.body};
  }

  /** Everything strict mode keeps about a student, to compare before and after. */
  async function strictSnapshot(userId: string) {
    const uid = new ObjectId(userId);
    const count = async (name: string, filter: object) =>
      (await db.getCollection(name)).countDocuments(filter as any);
    const either = {$in: [uid, userId]};
    const enrollment = await (
      await db.getCollection('enrollment')
    ).findOne({userId: uid, courseVersionId: new ObjectId(versionId)} as any);
    const progress = await (
      await db.getCollection('progress')
    ).findOne({userId: uid, courseVersionId: new ObjectId(versionId)} as any);
    return {
      attempts: await count('quiz_attempts', {userId: either}),
      submissions: await count('quiz_submission_results', {userId: either}),
      metrics: await count('user_quiz_metrics', {userId: either}),
      watchTime: await count('watchTime', {userId: uid}),
      hpLedger: await count('hp_ledger', {studentId: uid}),
      hpActivities: await count('hp_activities', {studentId: uid}),
      percentCompleted: enrollment?.percentCompleted ?? null,
      completedItemsCount: enrollment?.completedItemsCount ?? null,
      progress: progress
        ? {
            currentItem: progress.currentItem?.toString(),
            currentModule: progress.currentModule?.toString(),
            completed: progress.completed,
          }
        : null,
    };
  }

  const studyResultsRows = async (userId: string) =>
    (await db.getCollection('studyQuizResults'))
      .find({userId: new ObjectId(userId)} as any)
      .toArray();

  describe('starting a practice attempt', () => {
    it('starts with no strict attempts left, and leaves strict remaining attempts at 0', async () => {
      await seedCourse();
      const quiz = await addQuiz({maxAttempts: 1});
      const {token, userId} = await enroll();
      await strictAttempt(quiz, token, 5);
      const metricsCol = await db.getCollection('user_quiz_metrics');
      const filter = {userId: {$in: [new ObjectId(userId), userId]}} as any;
      // Used up (the first strict attempt doesn't always decrement on main:
      // see the report), so set it as a student who used every attempt.
      await metricsCol.updateOne(filter, {$set: {remainingAttempts: 0}});
      const metrics = () => metricsCol.findOne(filter);
      expect(
        (
          await as(request(app).post(`/quizzes/${quiz}/attempt`), token).send(
            {},
          )
        ).status,
      ).toBe(400);

      const res = await startPractice(quiz, token).expect(ok(200));
      expect(res.body.practiceId).toBeTruthy();
      expect(res.body.questionRenderViews).toHaveLength(5);
      expect(res.body.details.maxAttempts).toBe(1);
      expect((await metrics())?.remainingAttempts).toBe(0);
    }, 120000);

    it('draws 5 of 20 parameterised bank questions the way a strict attempt does', async () => {
      await seedCourse();
      const quiz = await addQuiz({questions: 20, draw: 5, parameterized: true});
      const {token} = await enroll();
      const res = await startPractice(quiz, token).expect(ok(200));
      expect(res.body.questionRenderViews).toHaveLength(5);
      const doc = await practiceDoc(res.body.practiceId);
      expect(doc!.questionDetails).toHaveLength(5);
      for (const [i, qd] of doc!.questionDetails.entries()) {
        expect(['1', '2', '3']).toContain(String(qd.parameterMap.x));
        // Rendered with the drawn value, never the raw tag, and no answers.
        expect(res.body.questionRenderViews[i].text).toBe(
          `What is ${qd.parameterMap.x} + 1?`,
        );
      }
      expect(JSON.stringify(res.body.questionRenderViews)).not.toMatch(
        /"value"|"expression"|explaination/,
      );
      const strict = await as(
        request(app).post(`/quizzes/${quiz}/attempt`),
        token,
      )
        .send({})
        .expect(ok(200));
      expect(strict.body.questionRenderViews).toHaveLength(5);
    }, 120000);

    it('scores a question once however often it is answered', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      const start = await startPractice(quiz, token).expect(ok(200));
      const doc = await practiceDoc(start.body.practiceId);
      const [first] = await answersFor(doc as any, 5);
      const res = await as(
        request(app).post(
          `/quizzes/${quiz}/practice/${start.body.practiceId}/submit`,
        ),
        token,
      )
        .send({answers: Array(5).fill(first)})
        .expect(ok(200));
      expect(res.body).toMatchObject({gradingStatus: 'FAILED', totalScore: 1});
    }, 120000);

    it('leaves written answers ungraded, as nobody reviews practice', async () => {
      await seedCourse();
      const mixed = await addQuiz({questions: 2});
      const essayOnly = await addQuiz({questions: 1});
      const {token} = await enroll();
      const submit = async (quiz: string) => {
        const start = await startPractice(quiz, token).expect(ok(200));
        const doc = await practiceDoc(start.body.practiceId);
        const answers = await answersFor(doc as any, 2);
        // The first question drawn becomes a written one.
        await (
          await db.getCollection('questions')
        ).updateOne({_id: new ObjectId(answers[0].questionId)}, {
          $set: {type: 'DESCRIPTIVE', solutionText: 'Model answer'},
        } as any);
        const res = await as(
          request(app).post(
            `/quizzes/${quiz}/practice/${start.body.practiceId}/submit`,
          ),
          token,
        )
          .send({
            answers: [
              {
                ...answers[0],
                questionType: 'DESCRIPTIVE',
                answer: {answerText: 'Mine'},
              },
              ...answers.slice(1),
            ],
          })
          .expect(ok(200));
        return res.body;
      };

      const graded = await submit(mixed);
      expect(graded).toMatchObject({
        gradingStatus: 'PASSED',
        totalScore: 1,
        totalMaxScore: 1,
      });
      expect(graded.overallFeedback[0]).toMatchObject({
        status: 'PENDING',
        score: 0,
        answerFeedback: 'Written answers are not graded in practice.',
      });

      const ungraded = await submit(essayOnly);
      expect(ungraded.gradingStatus ?? null).toBeNull();
      expect(ungraded.totalMaxScore).toBe(0);
    }, 120000);

    it('leaves out the peer question a strict attempt adds, and records no peer response', async () => {
      await seedCourse();
      const video = await addVideo();
      const quiz = await addQuiz();
      const {token} = await enroll();
      const peers = await db.getCollection('studentSegmentQuestions');
      const {insertedId} = await peers.insertOne({
        segmentId: new ObjectId(video),
        courseId: new ObjectId(courseId),
        courseVersionId: new ObjectId(versionId),
        createdBy: new ObjectId(),
        status: 'PENDING',
        gateState: 'COLLECTING',
        questionType: 'SELECT_ONE_IN_LOT',
        questionText: 'Peer question?',
        options: [{text: 'Yes'}, {text: 'No'}],
        correctOptionIndex: 0,
        responseCount: 0,
        createdAt: new Date(),
      } as any);

      const strict = await as(
        request(app).post(`/quizzes/${quiz}/attempt`),
        token,
      )
        .send({})
        .expect(ok(200));
      expect(
        strict.body.questionRenderViews.some((q: any) => q.isPeerContributed),
      ).toBe(true);

      const practice = await startPractice(quiz, token).expect(ok(200));
      expect(practice.body.questionRenderViews).toHaveLength(5);
      expect(
        practice.body.questionRenderViews.some((q: any) => q.isPeerContributed),
      ).toBe(false);
      const doc = await practiceDoc(practice.body.practiceId);
      expect(
        doc!.questionDetails.some(
          (qd: any) =>
            qd.source === 'STUDENT_GENERATED' ||
            qd.questionId.toString() === insertedId.toString(),
        ),
      ).toBe(false);
      const answers = await answersFor(doc as any, 5);
      await as(
        request(app).post(
          `/quizzes/${quiz}/practice/${practice.body.practiceId}/submit`,
        ),
        token,
      )
        .send({answers})
        .expect(ok(200));
      expect((await peers.findOne({_id: insertedId}))?.responseCount).toBe(0);
      expect(
        await (
          await db.getCollection('studentCrowdResponses')
        ).countDocuments({questionId: insertedId} as any),
      ).toBe(0);
    }, 120000);
  });

  describe('practice is allowed only where study mode is', () => {
    it('refuses a quiz whose module disallows study mode, naming module, and stores nothing', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token, userId} = await enroll();
      await admin(
        request(app).put(
          `/courses/versions/${versionId}/modules/${moduleId}/study-mode`,
        ),
      )
        .send({studyModeEnabled: false})
        .expect(ok(200));
      const res = await startPractice(quiz, token);
      expect(res.status).toBe(403);
      expect(res.body.name).toBe('STUDY_MODE_DISABLED');
      expect(res.body.details).toEqual({source: 'module'});
      expect(
        await (
          await db.getCollection('practiceAttempts')
        ).countDocuments({
          userId: new ObjectId(userId),
        } as any),
      ).toBe(0);
    }, 120000);

    it('refuses a quiz in a strict-only course, from course', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      await admin(request(app).put(`/courses/versions/${versionId}/mode`))
        .send({courseMode: 'strict'})
        .expect(ok(200));
      const res = await startPractice(quiz, token);
      expect(res.status).toBe(403);
      expect(res.body.details).toEqual({source: 'course'});
    }, 120000);

    it('refuses a locked quiz with CONTENT_LOCKED', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      await admin(
        request(app).put(`/courses/versions/${versionId}/items/${quiz}/lock`),
      )
        .send({isLocked: true})
        .expect(ok(200));
      const res = await startPractice(quiz, token);
      expect(res.status).toBe(403);
      expect(res.body.name).toBe('CONTENT_LOCKED');
    }, 120000);

    it('refuses a quiz not in the course version with 404, and a caller not enrolled', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const otherVersion = versionId;
      const otherCourse = courseId;
      const {token} = await enroll();
      await seedCourse();
      const {token: elsewhere} = await enroll();
      // The quiz belongs to the first course, not this one.
      expect((await startPractice(quiz, elsewhere)).status).toBe(404);
      expect(
        (
          await startPractice(new ObjectId().toString(), token, {
            courseId: otherCourse,
            versionId: otherVersion,
          })
        ).status,
      ).toBe(404);
      const notEnrolled = await startPractice(quiz, elsewhere, {
        courseId: otherCourse,
        versionId: otherVersion,
      });
      expect(notEnrolled.status).toBe(403);
      expect(notEnrolled.body.message).toMatch(/not enrolled/);
    }, 120000);

    it('starts after the strict deadline has passed', async () => {
      await seedCourse();
      const quiz = await addQuiz({deadline: new Date(Date.now() - 3600000)});
      const {token} = await enroll();
      const stored = await (
        await db.getCollection('quizzes')
      ).findOne({
        _id: new ObjectId(quiz),
      });
      expect(new Date(stored!.details.deadline) < new Date()).toBe(true);
      await startPractice(quiz, token).expect(ok(200));
    }, 120000);
  });

  describe('submitting a practice attempt', () => {
    it('shows score, pass or fail, and each correct answer when the quiz shows everything', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      const res = await practise(quiz, token, 3);
      expect(res.body).toMatchObject({
        totalScore: 3,
        totalMaxScore: 5,
        gradingStatus: 'FAILED',
      });
      expect(res.body.overallFeedback).toHaveLength(5);
    }, 120000);

    it('shows the score but no answers or explanations when the quiz hides them, as a strict submit does', async () => {
      await seedCourse();
      const quiz = await addQuiz({showAnswers: false, showExplanation: false});
      const {token} = await enroll();
      const res = await practise(quiz, token, 5);
      expect(res.body).toMatchObject({
        totalScore: 5,
        totalMaxScore: 5,
        gradingStatus: 'PASSED',
      });
      expect(res.body).not.toHaveProperty('overallFeedback');
      const strict = await strictAttempt(quiz, token, 5);
      expect(Object.keys(strict.result).sort()).toEqual(
        Object.keys(res.body).sort(),
      );
    }, 120000);

    it('shows no score or pass/fail when the quiz hides the score', async () => {
      await seedCourse();
      const quiz = await addQuiz({showScore: false});
      const {token} = await enroll();
      const res = await practise(quiz, token, 5);
      expect(res.body).not.toHaveProperty('totalScore');
      expect(res.body).not.toHaveProperty('totalMaxScore');
      expect(res.body).not.toHaveProperty('gradingStatus');
      expect(res.body.overallFeedback).toHaveLength(5);
    }, 120000);

    it('returns the first result on a second submit and stores nothing new', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token, userId} = await enroll();
      const start = await startPractice(quiz, token).expect(ok(200));
      const doc = await practiceDoc(start.body.practiceId);
      const submit = (right: number) =>
        answersFor(doc as any, right).then(answers =>
          as(
            request(app).post(
              `/quizzes/${quiz}/practice/${start.body.practiceId}/submit`,
            ),
            token,
          ).send({answers}),
        );
      const first = await submit(2);
      expect(first.status).toBe(200);
      const second = await submit(5);
      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      const rows = await studyResultsRows(userId);
      expect(rows).toHaveLength(1);
      expect(rows[0].submissions).toBe(1);
      expect(rows[0].latestScore).toBe(2);
    }, 120000);

    it('refuses with 410 a practice attempt more than 24 hours old, storing nothing', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token, userId} = await enroll();
      const start = await startPractice(quiz, token).expect(ok(200));
      const doc = await practiceDoc(start.body.practiceId);
      await (
        await db.getCollection('practiceAttempts')
      ).updateOne(
        {_id: new ObjectId(start.body.practiceId)},
        {$set: {createdAt: new Date(Date.now() - 25 * 3600 * 1000)}},
      );
      const res = await as(
        request(app).post(
          `/quizzes/${quiz}/practice/${start.body.practiceId}/submit`,
        ),
        token,
      ).send({answers: await answersFor(doc as any, 5)});
      expect(res.status).toBe(410);
      expect(await studyResultsRows(userId)).toHaveLength(0);
      expect(
        (await practiceDoc(start.body.practiceId))?.result,
      ).toBeUndefined();

      // Gone altogether (the TTL index removed it): also 410.
      const gone = await as(
        request(app).post(`/quizzes/${quiz}/practice/${new ObjectId()}/submit`),
        token,
      ).send({answers: []});
      expect(gone.status).toBe(410);
    }, 120000);

    it("refuses another student's practice attempt with 404", async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      const {token: other} = await enroll();
      const start = await startPractice(quiz, token).expect(ok(200));
      const res = await as(
        request(app).post(
          `/quizzes/${quiz}/practice/${start.body.practiceId}/submit`,
        ),
        other,
      ).send({answers: []});
      expect(res.status).toBe(404);
    }, 120000);
  });

  describe('practice never touches strict records (task 4.4)', () => {
    it('PracticeService builds without any strict repository or ProgressService, even transitively', async () => {
      const isolated = new Container();
      await isolated.load(
        ...coursesContainerModules,
        anomaliesContainerModule,
        settingContainerModule,
        courseRegistrationContainerModule,
        projectsContainerModule,
        reportsContainerModule,
        hpSystemContainerModule,
        ejectionPolicyContainerModule,
        emotionsContainerModule,
        genAIContainerModule,
        studentQuestionsContainerModule,
        announcementsContainerModule,
        auditTrailsContainerModule,
      );
      for (const forbidden of [
        QUIZZES_TYPES.UserQuizMetricsRepo,
        QUIZZES_TYPES.AttemptRepo,
        QUIZZES_TYPES.SubmissionRepo,
        USERS_TYPES.ProgressService,
        QUIZZES_TYPES.QuestionService,
        QUIZZES_TYPES.AttemptService,
      ]) {
        await isolated.unbind(forbidden);
        expect(isolated.isBound(forbidden)).toBe(false);
      }
      expect(
        isolated.get<PracticeService>(QUIZZES_TYPES.PracticeService),
      ).toBeInstanceOf(PracticeService);
      // The same unbinding does break AttemptService, so the check has teeth.
      expect(() => isolated.get(QUIZZES_TYPES.AttemptService)).toThrow();
    });

    it('a full practice start and passing submit changes no strict record, HP or current lesson (linear course)', async () => {
      await seedCourse();
      const quiz = await addQuiz({maxAttempts: 3});
      const {token, userId} = await enroll();
      const before = await strictSnapshot(userId);
      // Linear progression is on by default: the quiz is the current lesson.
      expect(before.progress?.currentItem).toBe(quiz);

      const res = await practise(quiz, token, 5);
      expect(res.body.gradingStatus).toBe('PASSED');

      expect(await strictSnapshot(userId)).toEqual(before);
      expect(before).toMatchObject({attempts: 0, submissions: 0, metrics: 0});
      const pct = await as(
        request(app).get(
          `/users/progress/courses/${courseId}/versions/${versionId}/percentage`,
        ),
        token,
      ).expect(ok(200));
      expect(pct.body).toMatchObject({completedItems: 0, percentCompleted: 0});
      // Strict mode still offers the quiz with all its attempts.
      const strict = await as(
        request(app).post(`/quizzes/${quiz}/attempt`),
        token,
      )
        .send({})
        .expect(ok(200));
      expect(strict.body.attemptId).toBeTruthy();
    }, 120000);

    it('a strict submission creates no study quiz result', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token, userId} = await enroll();
      const {result} = await strictAttempt(quiz, token, 5);
      expect(result.totalScore).toBe(5);
      expect(await studyResultsRows(userId)).toHaveLength(0);
      const results = await as(
        request(app).get(
          `/users/progress/courses/${courseId}/versions/${versionId}/study-quiz-results`,
        ),
        token,
      ).expect(ok(200));
      expect(results.body).toEqual([]);
    }, 120000);
  });

  describe('study quiz results (task 4.5)', () => {
    const results = (token: string) =>
      as(
        request(app).get(
          `/users/progress/courses/${courseId}/versions/${versionId}/study-quiz-results`,
        ),
        token,
      ).expect(ok(200));

    it('two practices scoring 2 then 4 of 5: 2 submissions, best 4 of 5, latest 4 of 5', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token} = await enroll();
      await practise(quiz, token, 2);
      await practise(quiz, token, 4);
      const res = await results(token);
      expect(res.body).toEqual([
        {
          quizId: quiz,
          submissions: 2,
          bestScore: 4,
          latestScore: 4,
          maxScore: 5,
          firstPracticedAt: expect.any(String),
          lastPracticedAt: expect.any(String),
        },
      ]);
      expect(
        new Date(res.body[0].lastPracticedAt) >=
          new Date(res.body[0].firstPracticedAt),
      ).toBe(true);
    }, 120000);

    it('a quiz that hides the score shows only submissions and dates', async () => {
      await seedCourse();
      const quiz = await addQuiz({showScore: false});
      const {token, userId} = await enroll();
      await practise(quiz, token, 3);
      const res = await results(token);
      expect(res.body).toEqual([
        {
          quizId: quiz,
          submissions: 1,
          firstPracticedAt: expect.any(String),
          lastPracticedAt: expect.any(String),
        },
      ]);
      // The score is still kept, for $max, just not shown.
      expect((await studyResultsRows(userId))[0].bestScore).toBe(3);
    }, 120000);

    it('an instructor gets a graded result but no study result is stored', async () => {
      await seedCourse();
      const quiz = await addQuiz();
      const {token, userId} = await enroll('INSTRUCTOR');
      const res = await practise(quiz, token, 4);
      expect(res.body.totalScore).toBe(4);
      expect(await studyResultsRows(userId)).toHaveLength(0);
    }, 120000);

    it('rejects a caller not enrolled', async () => {
      await seedCourse();
      const outsiderId = await userRepo.create({
        firebaseUID: faker.string.uuid(),
        email: faker.internet.email(),
        firstName: 'Not',
        lastName: 'Enrolled',
        roles: 'user',
      });
      registerTestUser(`out-${outsiderId}`, outsiderId, 'user');
      const res = await as(
        request(app).get(
          `/users/progress/courses/${courseId}/versions/${versionId}/study-quiz-results`,
        ),
        `out-${outsiderId}`,
      );
      expect(res.status).toBe(403);
    }, 120000);
  });

  describe('study progress with quizzes (task 5.2)', () => {
    const studyProgress = (token: string) =>
      as(
        request(app).get(
          `/users/progress/courses/${courseId}/versions/${versionId}/study-progress`,
        ),
        token,
      ).expect(ok(200));
    const strictPct = async (token: string) =>
      (
        await as(
          request(app).get(
            `/users/progress/courses/${courseId}/versions/${versionId}/percentage`,
          ),
          token,
        ).expect(ok(200))
      ).body;

    it('a practised quiz counts as covered and its result is in the response; strict progress stays 0%', async () => {
      await seedCourse();
      await addVideo();
      const quiz = await addQuiz();
      const {token, userId} = await enroll();
      const strictBefore = await strictPct(token);
      await practise(quiz, token, 1);
      const res = await studyProgress(token);
      expect(res.body).toMatchObject({
        studiedItems: 1,
        totalItems: 2,
        percentStudied: 50,
        studiedItemIds: [quiz],
        quizResults: [{quizId: quiz, submissions: 1, bestScore: 1}],
      });
      expect(await strictPct(token)).toEqual(strictBefore);
      expect(strictBefore).toMatchObject({percentCompleted: 0});

      // The teacher's enrollment list: study progress beside the unchanged strict value.
      const list = await admin(
        request(app).get(
          `/users/enrollments/courses/${courseId}/versions/${versionId}`,
        ),
      ).expect(ok(200));
      const student = list.body.enrollments.find(
        (e: any) => e.user._id?.toString() === userId,
      );
      expect(student.studyProgress).toEqual({
        studiedItems: 1,
        totalItems: 2,
        percentStudied: 50,
      });
      expect(student.progress).toBe(0);
    }, 120000);

    it('a strict completion still counts for study after the lesson leaves strict mode', async () => {
      await seedCourse();
      const article = await addBlog();
      await addBlog();
      const {token} = await enroll();
      const start = await as(
        request(app).post(
          `/users/progress/courses/${courseId}/versions/${versionId}/start`,
        ),
        token,
      )
        .send({itemId: article, moduleId, sectionId})
        .expect(ok(200));
      await as(
        request(app).post(
          `/users/progress/courses/${courseId}/versions/${versionId}/stop`,
        ),
        token,
      )
        .send({
          watchItemId: start.body.watchItemId,
          itemId: article,
          moduleId,
          sectionId,
        })
        .expect(ok(200));
      expect((await studyProgress(token)).body).toMatchObject({
        studiedItems: 1,
        studiedItemIds: [article],
      });

      await admin(
        request(app).put(
          `/courses/versions/${versionId}/items/${article}/availability`,
        ),
      )
        .send({mode: 'study'})
        .expect(ok(200));
      expect(await strictPct(token)).toMatchObject({
        totalItems: 1,
        completedItems: 0,
      });
      expect((await studyProgress(token)).body).toMatchObject({
        studiedItems: 1,
        totalItems: 2,
        studiedItemIds: [article],
      });
    }, 120000);
  });

  describe('the old frontend strict quiz flow (task 3.3)', () => {
    it('attempt and submit on a study-allowed quiz use an attempt, write a submission and move progress, as before', async () => {
      await seedCourse();
      const quiz = await addQuiz({maxAttempts: 5});
      const after = await addVideo();
      const {token, userId} = await enroll();
      expect((await strictSnapshot(userId)).progress?.currentItem).toBe(quiz);

      const metrics = async () =>
        (await db.getCollection('user_quiz_metrics')).findOne({
          userId: {$in: [new ObjectId(userId), userId]},
        } as any);
      const first = await strictAttempt(quiz, token, 5);
      expect(first.result).toMatchObject({
        totalScore: 5,
        totalMaxScore: 5,
        gradingStatus: 'PASSED',
      });
      const submission = await (
        await db.getCollection('quiz_submission_results')
      ).findOne({
        attemptId: {$in: [new ObjectId(first.attemptId), first.attemptId]},
      } as any);
      expect(submission?.gradingResult?.gradingStatus).toBe('PASSED');
      expect((await metrics())?.latestAttemptStatus).toBe('SUBMITTED');
      // A pass moves the strict pointer on, as before.
      expect((await strictSnapshot(userId)).progress?.currentItem).toBe(after);

      // A further attempt uses one up.
      const remaining = (await metrics())!.remainingAttempts;
      await strictAttempt(quiz, token, 5);
      expect((await metrics())!.remainingAttempts).toBe(remaining - 1);
      const snap = await strictSnapshot(userId);
      expect(snap).toMatchObject({attempts: 2, submissions: 2, metrics: 1});
      expect(await studyResultsRows(userId)).toHaveLength(0);
    }, 120000);
  });

  describe('repositories (task 4.2)', () => {
    it('StudyQuizResultRepository keeps one row per student, version and quiz under concurrent first submissions', async () => {
      const repo = container.get<StudyQuizResultRepository>(
        USERS_TYPES.StudyQuizResultRepo,
      );
      const key = {
        userId: new ObjectId().toString(),
        courseId: new ObjectId().toString(),
        courseVersionId: new ObjectId().toString(),
        quizId: new ObjectId().toString(),
      };
      await Promise.all(
        [1, 4, 2, 3, 0].map((score, i) =>
          repo.recordSubmission({
            ...key,
            score,
            maxScore: 5,
            at: new Date(Date.now() + i),
          }),
        ),
      );
      const rows = await repo.findForUsers(key.courseVersionId, [key.userId]);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        submissions: 5,
        bestScore: 4,
        maxScore: 5,
      });
      const indexes = await (
        await db.getCollection('studyQuizResults')
      ).indexes();
      expect(
        indexes.find(i => i.name === 'study_quiz_result_unique')?.unique,
      ).toBe(true);
    });

    it('PracticeAttemptRepository expires attempts after 24 hours and stores one result per attempt', async () => {
      const repo = container.get<PracticeAttemptRepository>(
        QUIZZES_TYPES.PracticeAttemptRepo,
      );
      const id = await repo.create({
        userId: new ObjectId(),
        courseId: new ObjectId(),
        courseVersionId: new ObjectId(),
        quizId: new ObjectId(),
        questionDetails: [],
        createdAt: new Date(),
      });
      const results = await Promise.all([
        repo.markSubmitted(id, {totalScore: 1}),
        repo.markSubmitted(id, {totalScore: 2}),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const indexes = await (
        await db.getCollection('practiceAttempts')
      ).indexes();
      expect(
        indexes.find(i => i.name === 'practice_attempt_ttl')
          ?.expireAfterSeconds,
      ).toBe(86400);
      expect(
        indexes.find(i => i.name === 'practice_attempt_user_quiz')?.key,
      ).toEqual({userId: 1, quizId: 1});
    });
  });
});

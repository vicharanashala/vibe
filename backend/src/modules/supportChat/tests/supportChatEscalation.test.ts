import { describe, it, expect, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { ChatService } from '../services/ChatService.js';
import { AdminService } from '../services/AdminService.js';
import { SupportQuestionRepository } from '../repositories/providers/mongodb/SupportQuestionRepository.js';
import { resolveSupportQueueCourseIds } from '../abilities/index.js';
import { FAQCategory, SupportQuestionStatus } from '../types.js';

/**
 * The bot used to report `isEscalated` in the HTTP response only, leaving the
 * stored question PENDING and indistinguishable from one it had answered. The
 * admin queue is built on the stored status, so these pin the write.
 */

function questionRepoStub(overrides: Partial<SupportQuestionRepository> = {}) {
  return {
    create: vi.fn(async (q: any) => ({ ...q, _id: new ObjectId() })),
    updateStatus: vi.fn(async () => null),
    setFaqMatch: vi.fn(async () => null),
    setEscalation: vi.fn(async () => null),
    findByUserId: vi.fn(async () => []),
    findForAdmin: vi.fn(async () => []),
    getStats: vi.fn(async () => ({
      total: 0,
      byStatus: {},
      avgResolutionTime: 0,
    })),
    ...overrides,
  } as unknown as SupportQuestionRepository;
}

describe('ChatService escalation', () => {
  it('stores ESCALATED when no FAQ matches', async () => {
    const questionRepo = questionRepoStub();
    const service = new ChatService(
      { retrieveFAQ: vi.fn(async () => null) } as any,
      { incrementUsageCount: vi.fn() } as any,
      questionRepo,
    );

    const result = await service.handleUserQuestion(new ObjectId(), {
      question: 'The video freezes halfway through',
    });

    expect(result.isEscalated).toBe(true);
    expect(questionRepo.updateStatus).toHaveBeenCalledWith(
      result.questionId,
      SupportQuestionStatus.ESCALATED,
    );
  });

  it('leaves an FAQ-answered question alone', async () => {
    const questionRepo = questionRepoStub();
    const faq = { _id: new ObjectId(), answer: 'Reload the page', createdAt: new Date() };
    const service = new ChatService(
      { retrieveFAQ: vi.fn(async () => ({ faq, score: 0.9 })) } as any,
      { incrementUsageCount: vi.fn(async () => undefined) } as any,
      questionRepo,
    );

    const result = await service.handleUserQuestion(new ObjectId(), { question: 'help' });

    expect(result.isEscalated).toBe(false);
    expect(questionRepo.updateStatus).not.toHaveBeenCalled();
  });

  it('attaches the learner issue report to the question', async () => {
    const questionRepo = questionRepoStub();
    const service = new ChatService({} as any, {} as any, questionRepo);
    const questionId = new ObjectId();

    await service.escalateQuestion(questionId, {
      category: FAQCategory.TECHNICAL,
      details: 'Player stops at 3:12 on Chrome',
      contactEmail: 'learner@example.com',
    });

    expect(questionRepo.setEscalation).toHaveBeenCalledWith(
      questionId,
      expect.objectContaining({
        category: FAQCategory.TECHNICAL,
        details: 'Player stops at 3:12 on Chrome',
        contactEmail: 'learner@example.com',
      }),
    );
  });
});

describe('AdminService queue', () => {
  it('defaults to the open queue, escalated included', async () => {
    const questionRepo = questionRepoStub();
    const service = new AdminService({} as any, questionRepo, {} as any);

    await service.getQuestions({ courseIds: undefined });

    expect(questionRepo.findForAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        statuses: [SupportQuestionStatus.ESCALATED, SupportQuestionStatus.PENDING],
        courseIds: undefined,
      }),
    );
  });

  it('passes an explicit status filter straight through', async () => {
    const questionRepo = questionRepoStub();
    const service = new AdminService({} as any, questionRepo, {} as any);

    await service.getQuestions({ courseIds: [] }, { status: SupportQuestionStatus.RESOLVED });

    expect(questionRepo.findForAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        statuses: [SupportQuestionStatus.RESOLVED],
        courseIds: [],
      }),
    );
  });
});

describe('support queue scope', () => {
  it('leaves admins unrestricted', () => {
    expect(
      resolveSupportQueueCourseIds({
        userId: 'u1',
        globalRole: 'admin',
        enrollments: [],
      } as any),
    ).toBeUndefined();
  });

  it('restricts an instructor to the courses they staff', () => {
    const courseId = new ObjectId().toString();
    const scope = resolveSupportQueueCourseIds({
      userId: 'u1',
      globalRole: 'user',
      enrollments: [
        { courseId, versionId: 'v1', role: 'INSTRUCTOR', cohortIds: null },
        { courseId: new ObjectId().toString(), versionId: 'v2', role: 'STUDENT', cohortIds: null },
      ],
    } as any);

    expect(scope?.map(id => id.toString())).toEqual([courseId]);
  });

  it('gives a plain learner an empty scope rather than a missing one', () => {
    const scope = resolveSupportQueueCourseIds({
      userId: 'u1',
      globalRole: 'user',
      enrollments: [
        { courseId: new ObjectId().toString(), versionId: 'v1', role: 'STUDENT', cohortIds: null },
      ],
    } as any);

    expect(scope).toEqual([]);
  });
});

describe('SupportQuestionRepository admin filter', () => {
  function repoWithCollection() {
    const cursor = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      toArray: vi.fn(async () => []),
    };
    const collection = { find: vi.fn(() => cursor) };
    const repo = new SupportQuestionRepository({
      getCollection: vi.fn(async () => collection),
    } as any);

    return { repo, collection };
  }

  it('matches nothing when the caller staffs no course', async () => {
    const { repo, collection } = repoWithCollection();

    await repo.findForAdmin({ courseIds: [] });

    expect(collection.find).toHaveBeenCalledWith({ courseId: { $in: [] } });
  });

  it('does not filter by course for an unrestricted caller', async () => {
    const { repo, collection } = repoWithCollection();

    await repo.findForAdmin({ statuses: [SupportQuestionStatus.ESCALATED] });

    expect(collection.find).toHaveBeenCalledWith({
      status: { $in: [SupportQuestionStatus.ESCALATED] },
    });
  });
});

describe('ChatService history', () => {
  it('enriches FAQ-matched questions with the matched FAQ answer', async () => {
    const userId = new ObjectId();
    const faqId = new ObjectId();

    const questionRepo = questionRepoStub({
      findByUserId: vi.fn(async () => [
        {
          _id: new ObjectId(),
          userId,
          question: 'How do I log in?',
          matchedFaqId: faqId,
          confidenceScore: 0.9,
          status: SupportQuestionStatus.ANSWERED,
          learnersSeenResponse: false,
          createdAt: new Date('2026-08-22T10:00:00.000Z'),
          updatedAt: new Date('2026-08-22T10:00:00.000Z'),
        },
        {
          _id: new ObjectId(),
          userId,
          question: 'Video stops at 2:00',
          status: SupportQuestionStatus.ESCALATED,
          learnersSeenResponse: false,
          createdAt: new Date('2026-08-22T10:05:00.000Z'),
          updatedAt: new Date('2026-08-22T10:05:00.000Z'),
        },
      ]),
    });
    const faqRepo = {
      findByIds: vi.fn(async () => [
        {
          _id: faqId,
          answer: 'Sign up with your registered email.',
          createdAt: new Date('2026-08-01T00:00:00.000Z'),
        },
      ]),
    } as any;

    const service = new ChatService({} as any, faqRepo, questionRepo);
    const history = await service.getQuestionHistory(userId, 30);

    expect(questionRepo.findByUserId).toHaveBeenCalledWith(userId, 30);
    expect(faqRepo.findByIds).toHaveBeenCalledWith([faqId]);
    expect(history[0].faqAnswer).toBe('Sign up with your registered email.');
    expect(history[0].faqSource).toContain('From our FAQ');
    expect(history[1].faqAnswer).toBeUndefined();
  });

  it('deduplicates matchedFaqId queries and ignores missing FAQs', async () => {
    const userId = new ObjectId();
    const sharedFaqId = new ObjectId();
    const missingFaqId = new ObjectId();

    const questionRepo = questionRepoStub({
      findByUserId: vi.fn(async () => [
        {
          _id: new ObjectId(),
          userId,
          question: 'First copy?',
          matchedFaqId: sharedFaqId,
          status: SupportQuestionStatus.ANSWERED,
          learnersSeenResponse: false,
          createdAt: new Date('2026-08-22T10:00:00.000Z'),
          updatedAt: new Date('2026-08-22T10:00:00.000Z'),
        },
        {
          _id: new ObjectId(),
          userId,
          question: 'Second copy?',
          matchedFaqId: new ObjectId(sharedFaqId.toString()),
          status: SupportQuestionStatus.ANSWERED,
          learnersSeenResponse: false,
          createdAt: new Date('2026-08-22T10:02:00.000Z'),
          updatedAt: new Date('2026-08-22T10:02:00.000Z'),
        },
        {
          _id: new ObjectId(),
          userId,
          question: 'Deleted FAQ question?',
          matchedFaqId: missingFaqId,
          status: SupportQuestionStatus.ANSWERED,
          learnersSeenResponse: false,
          createdAt: new Date('2026-08-22T10:04:00.000Z'),
          updatedAt: new Date('2026-08-22T10:04:00.000Z'),
        },
      ]),
    });
    const faqRepo = {
      findByIds: vi.fn(async () => [
        {
          _id: sharedFaqId,
          answer: 'Shared FAQ answer.',
          createdAt: new Date('2026-08-01T00:00:00.000Z'),
        },
      ]),
    } as any;

    const service = new ChatService({} as any, faqRepo, questionRepo);
    const history = await service.getQuestionHistory(userId, 50);

    expect(faqRepo.findByIds).toHaveBeenCalledTimes(1);
    const queriedIds = faqRepo.findByIds.mock.calls[0][0] as ObjectId[];
    expect(queriedIds.map(id => id.toString())).toEqual([
      sharedFaqId.toString(),
      missingFaqId.toString(),
    ]);
    expect(history[0].faqAnswer).toBe('Shared FAQ answer.');
    expect(history[1].faqAnswer).toBe('Shared FAQ answer.');
    expect(history[2].faqAnswer).toBeUndefined();
    expect(history[2].faqSource).toBeUndefined();
  });
});

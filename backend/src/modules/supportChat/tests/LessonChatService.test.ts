import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectId } from 'mongodb';
import { LessonChatService } from '../services/LessonChatService.js';

/**
 * Lesson chat must (a) answer from the current lesson, and (b) never fetch or
 * answer content the learner is not allowed to read. Both responsibilities sit
 * behind ItemService.readItem, so these specs pin the handoff to it as well as
 * the prompt content sent to the AI provider.
 */

function makeService(itemResult: any = makeItem(), version: any = null) {
  const itemService = {
    readItem: vi.fn(async () => {
      if (itemResult instanceof Error) throw itemResult;
      return itemResult;
    }),
  };
  const courseRepo = {
    readVersion: vi.fn(async () => version ?? {modules: [{moduleId: CONTEXT.moduleId, sections: [{sectionId: CONTEXT.sectionId, itemsGroupId: 'group-1'}]}]}),
  };
  const itemRepo = {
    readItemsGroup: vi.fn(async () => ({ items: [{_id: CONTEXT.itemId}] as any[] })),
  };
  const minimax = {
    isConfigured: vi.fn(() => true),
    askText: vi.fn(async () => 'A process has its own memory; a thread shares it.'),
  };

  const findOne = vi.fn().mockResolvedValue(null);
  const service = new LessonChatService(
    itemService as any,
    courseRepo as any,
    itemRepo as any,
    minimax as any,
    {getCollection: async () => ({findOne})} as any
  );

  return { service, itemService, courseRepo, itemRepo, minimax, findOne };
}

function makeItem(overrides: Record<string, any> = {}) {
  return {
    _id: 'item-1',
    name: 'Processes and threads',
    type: 'BLOG',
    description: 'An introduction to concurrency.',
    details: {
      content: 'A process is an independent program in execution. A thread is the smallest unit of execution inside a process.',
    },
    ...overrides,
  };
}

const CONTEXT = {
  courseId: '64b000000000000000000001',
  courseVersionId: '64b000000000000000000002',
  itemId: '64b000000000000000000003',
  moduleId: '64b000000000000000000004',
  sectionId: '64b000000000000000000005',
};

describe('LessonChatService', () => {
  beforeEach(() => { vi.stubEnv('LESSON_CHAT_PROVIDER', 'minimax'); });
  afterEach(() => { vi.unstubAllEnvs(); });
  it('answers with lesson content and the current question', async () => {
    const { service, minimax } = makeService();

    const result = await service.answerLessonQuestion(
      new ObjectId(),
      'What is the difference between a process and a thread?',
      CONTEXT
    );

    expect(minimax.askText).toHaveBeenCalledTimes(1);
    const [system, user, maxTokens] = (minimax.askText as any).mock.calls[0];
    expect(system).toContain('ViBe');
    expect(user).toContain('A process is an independent program');
    expect(user).toContain('What is the difference between a process and a thread?');
    expect(maxTokens).toBe(1200);

    expect(result).toEqual({
      response: 'A process has its own memory; a thread shares it.',
      courseId: CONTEXT.courseId,
      courseVersionId: CONTEXT.courseVersionId,
      itemId: CONTEXT.itemId,
    });
  });

  it('passes the authorized lesson ids through to ItemService', async () => {
    const { service, itemService } = makeService();

    await service.answerLessonQuestion(new ObjectId('64b000000000000000000009'), 'Explain this', CONTEXT);

    expect(itemService.readItem).toHaveBeenCalledWith(
      '64b000000000000000000009',
      CONTEXT.courseVersionId,
      CONTEXT.itemId,
      CONTEXT.courseId,
      CONTEXT.moduleId,
      CONTEXT.sectionId,
      undefined
    );
  });

  it('resolves module and section when the client did not send them', async () => {
    const version = {
      modules: [
        {
          moduleId: CONTEXT.moduleId,
          sections: [{ sectionId: CONTEXT.sectionId, itemsGroupId: 'group-1' }],
        },
      ],
    };
    const { service, itemService, courseRepo, itemRepo } = makeService(makeItem(), version);
    itemRepo.readItemsGroup.mockResolvedValueOnce({ items: [{ _id: CONTEXT.itemId }] });

    await service.answerLessonQuestion(new ObjectId(), 'Explain this', {
      ...CONTEXT,
      moduleId: undefined,
      sectionId: undefined,
    });

    expect(courseRepo.readVersion).toHaveBeenCalledWith(CONTEXT.courseVersionId);
    expect(itemService.readItem).toHaveBeenCalledWith(
      expect.any(String),
      CONTEXT.courseVersionId,
      CONTEXT.itemId,
      CONTEXT.courseId,
      CONTEXT.moduleId,
      CONTEXT.sectionId,
      undefined
    );
  });

  it('does not call the AI provider when the learner is not authorized', async () => {
    const denied = new Error('You are not enrolled in this course version');
    const { service, minimax } = makeService(denied);

    await expect(
      service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT)
    ).rejects.toThrow('not enrolled');

    expect(minimax.askText).not.toHaveBeenCalled();
  });

  it('caps very long lesson content before sending it to the provider', async () => {
    const { service, minimax } = makeService(
      makeItem({ details: { content: 'x'.repeat(20_000) } })
    );

    await service.answerLessonQuestion(new ObjectId(), 'Summarize this', CONTEXT);

    const user = (minimax.askText as any).mock.calls[0][1] as string;
    expect(user).toContain('[Lesson content truncated]');
    expect(user.length).toBeLessThan(9_000);
  });

  it('rejects an empty AI answer instead of showing a blank bubble', async () => {
    const { service, minimax } = makeService();
    minimax.askText.mockResolvedValueOnce('   ');

    await expect(
      service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT)
    ).rejects.toThrow('empty answer');
  });
  it('rejects an item outside the supplied section before calling MiniMax', async () => {
    const {service, minimax} = makeService();
    await expect(service.answerLessonQuestion(new ObjectId(), 'Explain this', {
      ...CONTEXT, sectionId: new ObjectId().toString(),
    })).rejects.toMatchObject({httpCode: 403});
    expect(minimax.askText).not.toHaveBeenCalled();
  });

  it('reports missing provider configuration without making an AI request', async () => {
    const {service, minimax} = makeService();
    minimax.isConfigured.mockReturnValue(false);
    await expect(service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT))
      .rejects.toMatchObject({httpCode: 503});
    expect(minimax.askText).not.toHaveBeenCalled();
  });
  it('uses the authorized video excerpt and excludes its URL', async () => {
    const {service, minimax, findOne} = makeService(makeItem({
      type: 'VIDEO', details: {URL: 'https://video.invalid/private'},
    }));
    findOne.mockResolvedValue({text: 'A variable names a value.'});
    await service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT);
    expect(findOne).toHaveBeenCalledWith({
      segmentId: CONTEXT.itemId, source: 'TRANSCRIPT',
      courseVersionId: {$in: [CONTEXT.courseVersionId, null]},
    }, expect.anything());
    const prompt = (minimax.askText as any).mock.calls[0][1];
    expect(prompt).toContain('A variable names a value.');
    expect(prompt).not.toContain('video.invalid');
  });

  it('does not query transcripts for an inaccessible lesson', async () => {
    const {service, findOne} = makeService(new Error('denied'));
    await expect(service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT))
      .rejects.toThrow('denied');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('uses a description without claiming the video was watched', async () => {
    const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
    findOne.mockRejectedValue(new Error('optional lookup timed out'));
    await service.answerLessonQuestion(new ObjectId(), 'Explain this', CONTEXT);
    const prompt = (minimax.askText as any).mock.calls[0][1];
    expect(prompt).toContain('An introduction to concurrency.');
    expect(prompt).toContain('No transcript is available');
  });
  it.each(['2:30', '00:02:30', '2 minutes 30 seconds', '150 seconds'])(
    'does not infer instructor speech at %s from untimed text', async time => {
      const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
      findOne.mockResolvedValue({text: 'A general description of variables.'});
      const result = await service.answerLessonQuestion(new ObjectId(),
        'What exactly did the instructor explain at ' + time + '?', CONTEXT);
      expect(result.response).toContain("I can't verify");
      expect(minimax.askText).not.toHaveBeenCalled();
    });
  it('uses only a matching caption with an exclusive end time', async () => {
    const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
    findOne.mockResolvedValue({chunks: [
      {timestamp: [140, 150], text: 'Before'},
      {timestamp: [150, 154], text: 'Assign a value to x.'},
    ]});
    const result = await service.answerLessonQuestion(new ObjectId(), 'Quote the caption at 2:30?', CONTEXT);
    expect(result.response).toContain('Assign a value to x.');
    expect(result.response).not.toContain('Before');
    const gap = await service.answerLessonQuestion(new ObjectId(), 'What happens at 2:34?', CONTEXT);
    expect(gap.response).toContain("I can't verify");
    expect(minimax.askText).not.toHaveBeenCalled();
  });
  it('still allows the model to answer unrelated questions', async () => {
    const {service, minimax} = makeService(makeItem({type: 'VIDEO'}));
    await service.answerLessonQuestion(new ObjectId(), 'What is the capital of France?', CONTEXT);
    expect(minimax.askText).toHaveBeenCalledOnce();
  });
  it('answers both timestamps and both concepts in one numbered message', async () => {
    const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
    findOne.mockResolvedValue({chunks: [
      {timestamp: [147, 155], text: 'Separate arguments'},
      {timestamp: [298, 305], text: 'Age example'},
    ]});
    minimax.askText.mockResolvedValueOnce(JSON.stringify(['Separate arguments', 'Age example', 'Join strings', 'int, float, str, bool']));
    const result = await service.answerLessonQuestion(new ObjectId(), [
      '1. What exactly did the instructor explain at 2:30?',
      '2. What did the instructor say at 5:00?',
      '3. Explain string concatenation as discussed in this lesson.',
      '4. What are the four basic data types discussed in this video?',
    ].join('\n'), CONTEXT);
    expect(result.response.split('\n\n')).toEqual([
      '1. Separate arguments',
      '2. Age example',
      '3. Join strings', '4. int, float, str, bool',
    ]);
    expect(minimax.askText).toHaveBeenCalledTimes(1);
  });

  it('retains a missing caption notice between two conceptual answers', async () => {
    const {service, minimax} = makeService(makeItem({type: 'VIDEO'}));
    minimax.askText.mockResolvedValueOnce('["First","Last"]');
    const {response} = await service.answerLessonQuestion(new ObjectId(),
      '1) Explain variables. 2) What happened at 2:30? 3) Explain strings.', CONTEXT);
    expect(response).toMatch(/^1\. First\n\n2\. I can't verify.*\n\n3\. Last$/);
  });
  it('keeps the full comparison and retrieves context for both times in reverse order', async () => {
    const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
    findOne.mockResolvedValue({chunks: [
      {timestamp: [147, 155], text: 'Separate print arguments'},
      {timestamp: [155, 162], text: 'Add a comma'},
      {timestamp: [291, 298], text: 'Use f-strings'},
      {timestamp: [330, 338], text: 'Run the example'},
    ]});
    const question = 'Are there other ways? Is the example at 5:30 same as 2:30 or different?';
    minimax.askText.mockResolvedValueOnce('Similar output, different techniques.');
    const result = await service.answerLessonQuestion(new ObjectId(), question, CONTEXT);
    expect(result.response).toBe('Similar output, different techniques.');
    const prompt = (minimax.askText as any).mock.calls[0][1];
    for (const fragment of [question, '5:30', '2:30', 'Use f-strings', 'Add a comma']) {
      expect(prompt).toContain(fragment);
    }
    expect(minimax.askText).toHaveBeenCalledOnce();
  });
  it('passes a missing cue warning along with the available comparison evidence', async () => {
    const {service, minimax, findOne} = makeService(makeItem({type: 'VIDEO'}));
    findOne.mockResolvedValue({chunks: [{timestamp: [147, 155], text: 'Separate arguments'}]});
    await service.answerLessonQuestion(new ObjectId(), 'Compare 2:30 and 5:30', CONTEXT);
    const prompt = (minimax.askText as any).mock.calls[0][1];
    expect(prompt).toContain('Separate arguments');
    expect(prompt).toContain('5:30 — No matching caption');
  });
});

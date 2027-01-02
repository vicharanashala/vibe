import 'reflect-metadata';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {ObjectId} from 'mongodb';

import {MongoDatabase} from '#root/shared/database/providers/mongo/MongoDatabase.js';
import {StudyViewRepository} from '#root/shared/database/providers/mongo/repositories/StudyViewRepository.js';
import {
  computeStudyProgress,
  eligibleLessons,
  lessonsOf,
} from '../services/StudyProgressService.js';

const id = () => new ObjectId().toString();

/** A small course: module A (study allowed) and module B (study mode off). */
function course() {
  const ids = {v1: id(), v2: id(), a1: id(), q1: id(), b1: id(), hidden: id()};
  const gA = id();
  const gB = id();
  const version = {
    modules: [
      {moduleId: 'mA', sections: [{sectionId: 'sA', itemsGroupId: gA}]},
      {
        moduleId: 'mB',
        studyModeEnabled: false,
        sections: [{sectionId: 'sB', itemsGroupId: gB}],
      },
    ],
  };
  const groups = [
    {
      _id: gA,
      items: [
        {_id: ids.v1, type: 'VIDEO'},
        {_id: ids.v2, type: 'VIDEO'},
        {_id: ids.a1, type: 'BLOG'},
        {_id: ids.q1, type: 'QUIZ'},
        {_id: ids.hidden, type: 'VIDEO', isHidden: true},
      ],
    },
    {_id: gB, items: [{_id: ids.b1, type: 'VIDEO'}]},
  ];
  return {ids, version, groups};
}

describe('study progress calculation', () => {
  it('counts study views and strict completions together', () => {
    const {ids, version, groups} = course();
    const eligible = eligibleLessons(lessonsOf(version, groups));
    expect(eligible).toEqual([ids.v1, ids.v2, ids.a1, ids.q1]);
    const p = computeStudyProgress(eligible, [ids.v1], [ids.a1]);
    expect(p).toMatchObject({
      studiedItems: 2,
      totalItems: 4,
      percentStudied: 50,
    });
    expect(p.studiedItemIds.sort()).toEqual([ids.v1, ids.a1].sort());
  });

  it('leaves out strict-only and hidden lessons from the total, and counts study-allowed quizzes', () => {
    const {ids, version, groups} = course();
    const eligible = eligibleLessons(lessonsOf(version, groups));
    expect(eligible).not.toContain(ids.b1);
    expect(eligible).not.toContain(ids.hidden);
    expect(eligible).toContain(ids.q1);
    // A strict completion of a strict-only video doesn't count either.
    expect(computeStudyProgress(eligible, [], [ids.b1]).studiedItems).toBe(0);
  });

  it('follows the teacher turning study mode off and on again', () => {
    const {ids, version, groups} = course();
    (version.modules[0] as {studyModeEnabled?: boolean}).studyModeEnabled =
      false;
    const off = computeStudyProgress(
      eligibleLessons(lessonsOf(version, groups)),
      [ids.v1],
      [],
    );
    expect(off).toMatchObject({studiedItems: 0, totalItems: 0});
    (
      version.modules[0] as {studyModeEnabled?: boolean | null}
    ).studyModeEnabled = null;
    const on = computeStudyProgress(
      eligibleLessons(lessonsOf(version, groups)),
      [ids.v1],
      [],
    );
    expect(on).toMatchObject({studiedItems: 1, totalItems: 4});
  });

  it('is 0 of 0 with 0% when nothing can be studied', () => {
    expect(computeStudyProgress([], [], [])).toEqual({
      studiedItems: 0,
      totalItems: 0,
      percentStudied: 0,
      studiedItemIds: [],
    });
  });

  it('honours an item that turns study mode back on inside a disabled module', () => {
    const {ids, version, groups} = course();
    (groups[1].items[0] as {studyModeEnabled?: boolean}).studyModeEnabled =
      true;
    expect(eligibleLessons(lessonsOf(version, groups))).toContain(ids.b1);
  });
});

/**
 * Every backend/study-progress scenario at the calculation level. `completed`
 * is what getCompletedItemIdsIgnoringStrictMode returns (strict completions
 * kept after a lesson leaves strict mode); `practised` the practised quizzes.
 */
describe('study progress with modes (spec backend/study-progress)', () => {
  type Ref = {
    _id: string;
    type: string;
    studyModeEnabled?: boolean | null;
    strictModeEnabled?: boolean | null;
  };
  function build(
    refs: Ref[],
    opts: {courseMode?: 'both' | 'strict' | 'study'; module?: object} = {},
  ) {
    const g = id();
    const version = {
      courseMode: opts.courseMode,
      modules: [
        {
          moduleId: 'm',
          ...opts.module,
          sections: [{sectionId: 's', itemsGroupId: g}],
        },
      ],
    };
    return {version, groups: [{_id: g, items: refs}]};
  }
  const eligibleOf = (b: ReturnType<typeof build>) =>
    eligibleLessons(lessonsOf(b.version, b.groups));
  const studyOff = {studyModeEnabled: false};
  const studyOnly = {studyModeEnabled: true, strictModeEnabled: false};

  it('mix of study and strict: 2 of 4', () => {
    const [a, b, c, d] = [id(), id(), id(), id()];
    const e = eligibleOf(
      build([
        {_id: a, type: 'VIDEO'},
        {_id: b, type: 'BLOG'},
        {_id: c, type: 'VIDEO'},
        {_id: d, type: 'BLOG'},
      ]),
    );
    expect(computeStudyProgress(e, [a], [c])).toMatchObject({
      studiedItems: 2,
      totalItems: 4,
      percentStudied: 50,
    });
  });

  it('strict-only lessons and quizzes where study mode is off are left out: total 3', () => {
    const v = [id(), id(), id()];
    const g1 = id();
    const g2 = id();
    const version = {
      modules: [
        {moduleId: 'm1', sections: [{sectionId: 's1', itemsGroupId: g1}]},
        {
          moduleId: 'm2',
          studyModeEnabled: false,
          sections: [{sectionId: 's2', itemsGroupId: g2}],
        },
      ],
    };
    const groups = [
      {
        _id: g1,
        items: [
          ...v.map(_id => ({_id, type: 'VIDEO'})),
          {_id: id(), type: 'QUIZ', ...studyOff},
          {_id: id(), type: 'QUIZ', ...studyOff},
        ],
      },
      {_id: g2, items: [{_id: id(), type: 'VIDEO'}]},
    ];
    expect(eligibleLessons(lessonsOf(version, groups))).toEqual(v);
  });

  it('study-allowed quizzes are counted: total 5', () => {
    const e = eligibleOf(
      build([
        {_id: id(), type: 'VIDEO'},
        {_id: id(), type: 'VIDEO'},
        {_id: id(), type: 'VIDEO'},
        {_id: id(), type: 'QUIZ'},
        {_id: id(), type: 'QUIZ'},
        {_id: id(), type: 'VIDEO', ...studyOff},
      ]),
    );
    expect(e).toHaveLength(5);
  });

  it('a practised quiz counts as covered, at any score', () => {
    const q = id();
    const e = eligibleOf(build([{_id: q, type: 'QUIZ'}]));
    expect(computeStudyProgress(e, [], [], [q])).toMatchObject({
      studiedItems: 1,
      totalItems: 1,
      studiedItemIds: [q],
    });
  });

  it('nothing studyable is 0 of 0 with 0%', () => {
    const e = eligibleOf(
      build([{_id: id(), type: 'VIDEO'}], {courseMode: 'strict'}),
    );
    expect(computeStudyProgress(e, [], [])).toMatchObject({
      studiedItems: 0,
      totalItems: 0,
      percentStudied: 0,
    });
  });

  it('a study-only course counts everything, whatever the module says', () => {
    const e = eligibleOf(
      build(
        [
          {_id: id(), type: 'VIDEO'},
          {_id: id(), type: 'QUIZ'},
        ],
        {
          courseMode: 'study',
          module: studyOff,
        },
      ),
    );
    expect(e).toHaveLength(2);
  });

  it('drops lessons in neither mode from the total', () => {
    const [ok, none] = [id(), id()];
    const e = eligibleOf(
      build([
        {_id: ok, type: 'VIDEO'},
        {
          _id: none,
          type: 'VIDEO',
          studyModeEnabled: false,
          strictModeEnabled: false,
        },
      ]),
    );
    expect(e).toEqual([ok]);
    expect(
      lessonsOf(
        build([
          {
            _id: none,
            type: 'VIDEO',
            studyModeEnabled: false,
            strictModeEnabled: false,
          },
        ]).version,
        build([]).groups,
      ),
    ).toEqual([]);
  });

  describe('the four confirmed cases', () => {
    it('a study-only item studied counts for study', () => {
      const v = id();
      const e = eligibleOf(build([{_id: v, type: 'VIDEO', ...studyOnly}]));
      expect(computeStudyProgress(e, [v], []).studiedItems).toBe(1);
    });

    it('a strict-only item completed in strict mode does not count for study', () => {
      const v = id();
      const other = id();
      const e = eligibleOf(
        build([
          {_id: v, type: 'VIDEO', ...studyOff},
          {_id: other, type: 'VIDEO'},
        ]),
      );
      expect(e).toEqual([other]);
      expect(computeStudyProgress(e, [], [v]).studiedItems).toBe(0);
    });

    it('a both-modes item completed in strict mode counts for study', () => {
      const v = id();
      const e = eligibleOf(build([{_id: v, type: 'VIDEO'}]));
      expect(computeStudyProgress(e, [], [v]).studiedItems).toBe(1);
    });

    it('a both-modes quiz passed in strict mode counts as covered without practice', () => {
      const q = id();
      const e = eligibleOf(build([{_id: q, type: 'QUIZ'}]));
      expect(computeStudyProgress(e, [], [q], [])).toMatchObject({
        studiedItems: 1,
        studiedItemIds: [q],
      });
    });
  });

  it('removed from strict mode after a strict completion: still covered for study', () => {
    const v = id();
    // The completion comes from the unfiltered read, so it is still here.
    const e = eligibleOf(build([{_id: v, type: 'VIDEO', ...studyOnly}]));
    expect(computeStudyProgress(e, [], [v]).studiedItems).toBe(1);
  });

  it('removed from study mode after studying: leaves the study total and covered count', () => {
    const [v, other] = [id(), id()];
    const e = eligibleOf(
      build([
        {_id: v, type: 'VIDEO', ...studyOff},
        {_id: other, type: 'VIDEO'},
      ]),
    );
    expect(computeStudyProgress(e, [v], [])).toMatchObject({
      studiedItems: 0,
      totalItems: 1,
    });
  });

  it('a studied study-only video put into strict mode stays covered for study', () => {
    const v = id();
    const e = eligibleOf(
      build([
        {
          _id: v,
          type: 'VIDEO',
          studyModeEnabled: true,
          strictModeEnabled: true,
        },
      ]),
    );
    expect(computeStudyProgress(e, [v], []).studiedItems).toBe(1);
  });
});

describe('StudyViewRepository', () => {
  let db: MongoDatabase;
  let repo: StudyViewRepository;
  beforeAll(async () => {
    db = new MongoDatabase(
      process.env.DB_URL,
      'study_views_test_' + Date.now(),
    );
    await db.connect();
    repo = new StudyViewRepository(db);
  });
  afterAll(async () => {
    await db.disconnect?.();
  });

  it('keeps one view per student, version and lesson, with the first time', async () => {
    const view = {
      userId: id(),
      courseId: id(),
      courseVersionId: id(),
      itemId: id(),
    };
    await repo.recordView(view);
    const col = await db.getCollection<{firstStudiedAt: Date}>('studyViews');
    const first = (await col.findOne({}))!.firstStudiedAt;
    await new Promise(r => setTimeout(r, 20));
    await repo.recordView(view);
    await Promise.all([repo.recordView(view), repo.recordView(view)]);
    const docs = await col.find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(docs[0].firstStudiedAt).toEqual(first);
  });

  it('finds views only for the given users and lessons', async () => {
    const versionId = id();
    const [u1, u2, u3] = [id(), id(), id()];
    const [i1, i2] = [id(), id()];
    const courseId = id();
    await repo.recordView({
      userId: u1,
      courseId,
      courseVersionId: versionId,
      itemId: i1,
    });
    await repo.recordView({
      userId: u2,
      courseId,
      courseVersionId: versionId,
      itemId: i2,
    });
    await repo.recordView({
      userId: u3,
      courseId,
      courseVersionId: versionId,
      itemId: i1,
    });
    await repo.recordView({
      userId: u1,
      courseId,
      courseVersionId: id(),
      itemId: i1,
    });
    const found = await repo.findViews(versionId, [u1, u2], [i1]);
    expect(found).toEqual([{userId: u1, itemId: i1}]);
    expect(await repo.findViews(versionId, [], [i1])).toEqual([]);
  });
});

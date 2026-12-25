import {MongoDatabase} from '#shared/database/providers/mongo/MongoDatabase.js';
import {ObjectId} from 'mongodb';

export const seedDemoConceptCourse = async (db: MongoDatabase) => {
  try {
    const courseCollection = await db.getCollection('newCourse');
    const versionCollection = await db.getCollection('newCourseVersion');
    const itemsGroupCollection = await db.getCollection('itemsGroup');
    const questionBankCollection = await db.getCollection('questionBanks');
    const questionCollection = await db.getCollection('questions');
    const userCollection = await db.getCollection('users');
    const enrollmentCollection = await db.getCollection('enrollment');
    const progressCollection = await db.getCollection('progress');
    const courseSettingsCollection = await db.getCollection('courseSettings');

    let demoCourse = await courseCollection.findOne({name: 'Data Structures & Algorithms in Python (Demo)'});
    let courseId: ObjectId;
    let versionId: ObjectId;
    let moduleId: ObjectId;
    let sectionId: ObjectId;
    let videoItemId: ObjectId;

    if (!demoCourse) {
      console.log('[SEED] Seeding Demo Concept Course: "Data Structures & Algorithms in Python"...');

      // 1. Create Questions with Concept Tags
      const q1Id = new ObjectId();
      const q2Id = new ObjectId();
      const q3Id = new ObjectId();
      const q4Id = new ObjectId();

      await questionCollection.insertMany([
        {
          _id: q1Id,
          text: 'What is the time complexity of accessing an element in a Python array by index?',
          type: 'SELECT_ONE_IN_LOT',
          isParameterized: false,
          timeLimitSeconds: 60,
          points: 10,
          priority: 'MEDIUM',
          concepts: ['Arrays & Memory', 'Big-O Notation'],
          incorrectLotItems: [
            {_id: new ObjectId(), text: 'O(n)', explaination: 'Linear search takes O(n), index access is faster.'},
            {_id: new ObjectId(), text: 'O(log n)', explaination: 'Binary search takes O(log n).'},
          ],
          correctLotItem: {_id: new ObjectId(), text: 'O(1)', explaination: 'Array element access by index is constant time O(1).'},
          createdAt: new Date(),
        },
        {
          _id: q2Id,
          text: 'Which condition is mandatory to prevent infinite calls in a recursive function?',
          type: 'SELECT_ONE_IN_LOT',
          isParameterized: false,
          timeLimitSeconds: 60,
          points: 10,
          priority: 'HIGH',
          concepts: ['Recursion & Stack'],
          incorrectLotItems: [
            {_id: new ObjectId(), text: 'A loop counter', explaination: 'Recursion uses function calls, not loops.'},
            {_id: new ObjectId(), text: 'A global variable', explaination: 'Global variables are not required.'},
          ],
          correctLotItem: {_id: new ObjectId(), text: 'A base case', explaination: 'A base case stops the recursive stack calls.'},
          createdAt: new Date(),
        },
        {
          _id: q3Id,
          text: 'In a singly linked list, what reference must a node hold besides its value?',
          type: 'SELECT_ONE_IN_LOT',
          isParameterized: false,
          timeLimitSeconds: 60,
          points: 10,
          priority: 'MEDIUM',
          concepts: ['Linked Lists & Pointers'],
          incorrectLotItems: [
            {_id: new ObjectId(), text: 'Reference to the previous node', explaination: 'That is for a doubly linked list.'},
            {_id: new ObjectId(), text: 'Reference to the head node', explaination: 'Only the head pointer holds that.'},
          ],
          correctLotItem: {_id: new ObjectId(), text: 'Pointer/reference to the next node', explaination: 'Singly linked nodes point to the next node.'},
          createdAt: new Date(),
        },
        {
          _id: q4Id,
          text: 'What happens to the call stack if a recursive function lacks a base case?',
          type: 'SELECT_ONE_IN_LOT',
          isParameterized: false,
          timeLimitSeconds: 60,
          points: 10,
          priority: 'HIGH',
          concepts: ['Recursion & Stack'],
          incorrectLotItems: [
            {_id: new ObjectId(), text: 'The program returns 0 automatically', explaination: 'No, it keeps pushing frames.'},
            {_id: new ObjectId(), text: 'The array overflows', explaination: 'Arrays are not involved.'},
          ],
          correctLotItem: {_id: new ObjectId(), text: 'StackOverflowError (RecursionError)', explaination: 'Infinite recursion exhausts call stack space.'},
          createdAt: new Date(),
        },
      ]);

      // 2. Create Question Bank
      const qbId = new ObjectId();
      await questionBankCollection.insertOne({
        _id: qbId,
        title: 'DSA Concept Diagnostic Question Bank',
        description: 'Questions tagged with concepts for DSA Learning Gap Analysis',
        questions: [q1Id, q2Id, q3Id, q4Id],
        tags: ['Arrays', 'Recursion', 'Linked Lists'],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 3. Create Items Group & Items
      const quizItemId = new ObjectId();
      videoItemId = new ObjectId();
      const video2Id = new ObjectId();
      const itemsGroupId = new ObjectId();

      await itemsGroupCollection.insertOne({
        _id: itemsGroupId,
        items: [
          {
            _id: videoItemId,
            type: 'VIDEO',
            name: 'Understanding Recursion & Call Stacks',
            description: 'Video lesson covering base cases and recursive stack execution.',
            url: 'https://www.youtube.com/watch?v=Mv9NEXX1VHc',
          },
          {
            _id: video2Id,
            type: 'VIDEO',
            name: 'Arrays, Memory Allocation & Big-O',
            description: 'Deep dive into array indexing, contiguous memory blocks, and algorithmic complexity.',
            url: 'https://www.youtube.com/watch?v=41GSinwoMYA',
          },
          {
            _id: quizItemId,
            type: 'QUIZ',
            name: 'DSA Concept Mastery Active Assessment',
            description: 'Quiz evaluating Arrays, Recursion, and Linked Lists.',
            details: {
              quizType: 'PRACTICE',
              maxAttempts: -1,
              passThreshold: 0.6,
              questionBankRefs: [{bankId: qbId, count: 4}],
              showScoreAfterSubmission: true,
              showExplanationAfterSubmission: true,
            },
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 4. Create Course Version
      courseId = new ObjectId();
      versionId = new ObjectId();
      moduleId = new ObjectId();
      sectionId = new ObjectId();

      await versionCollection.insertOne({
        _id: versionId,
        courseId,
        versionStatus: 'active',
        modules: [
          {
            moduleId,
            name: 'Module 1: Core Data Structures & Recursion',
            description: 'Foundational concepts in Python Data Structures',
            order: 1,
            sections: [
              {
                sectionId,
                name: 'Recursion & Memory Management',
                itemsGroupId,
                order: 1,
              },
            ],
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // 5. Create Course
      await courseCollection.insertOne({
        _id: courseId,
        name: 'Data Structures & Algorithms in Python (Demo)',
        description: 'Interactive demo course equipped with AI-Powered Learning Gap Analyzer & Concept Tagging.',
        versions: [versionId],
        activeVersion: versionId,
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      console.log(`[SEED] Demo Course Created! Course ID: ${courseId.toString()}, Version ID: ${versionId.toString()}`);
    } else {
      courseId = demoCourse._id as ObjectId;
      const versionDoc = await versionCollection.findOne({courseId});
      if (!versionDoc) return;
      versionId = versionDoc._id as ObjectId;
      moduleId = versionDoc.modules[0].moduleId;
      sectionId = versionDoc.modules[0].sections[0].sectionId;
      const itemsGroup = await itemsGroupCollection.findOne({_id: versionDoc.modules[0].sections[0].itemsGroupId});

      if (itemsGroup) {
        const qbDoc = await questionBankCollection.findOne({ title: /DSA Concept Diagnostic/i });
        const qbId = qbDoc ? qbDoc._id : new ObjectId();
        const v1Id = itemsGroup.items[0]?._id || new ObjectId();
        const v2Id = new ObjectId();
        const qzId = new ObjectId();

        await itemsGroupCollection.updateOne(
          { _id: itemsGroup._id },
          {
            $set: {
              items: [
                {
                  _id: v1Id,
                  type: 'VIDEO',
                  name: 'Understanding Recursion & Call Stacks',
                  description: 'Video lesson covering base cases and recursive stack execution.',
                  url: 'https://www.youtube.com/watch?v=Mv9NEXX1VHc',
                  order: '1',
                },
                {
                  _id: v2Id,
                  type: 'VIDEO',
                  name: 'Arrays, Memory Allocation & Big-O',
                  description: 'Deep dive into array indexing, contiguous memory blocks, and algorithmic complexity.',
                  url: 'https://www.youtube.com/watch?v=41GSinwoMYA',
                  order: '2',
                },
                {
                  _id: qzId,
                  type: 'QUIZ',
                  name: 'DSA Concept Mastery Active Assessment',
                  description: 'Quiz evaluating Arrays, Recursion, and Linked Lists.',
                  order: '3',
                  details: {
                    quizType: 'PRACTICE',
                    maxAttempts: -1,
                    passThreshold: 0.6,
                    questionBankRefs: [{ bankId: qbId, count: 4 }],
                    showScoreAfterSubmission: true,
                    showExplanationAfterSubmission: true,
                  },
                },
              ],
            },
          },
        );

        // Also seed the actual video and quiz documents so ItemRepository.readItem finds them!
        const videosColl = await db.getCollection('videos');
        const quizzesColl = await db.getCollection('quizzes');

        await videosColl.updateOne(
          { _id: new ObjectId(v1Id.toString()) },
          {
            $set: {
              _id: new ObjectId(v1Id.toString()),
              type: 'VIDEO',
              name: 'Understanding Recursion & Call Stacks',
              description: 'Video lesson covering base cases and recursive stack execution.',
              url: 'https://www.youtube.com/watch?v=Mv9NEXX1VHc',
              startTime: 0,
              endTime: 600,
              points: 10,
              isDeleted: false,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );

        await videosColl.updateOne(
          { _id: new ObjectId(v2Id.toString()) },
          {
            $set: {
              _id: new ObjectId(v2Id.toString()),
              type: 'VIDEO',
              name: 'Arrays, Memory Allocation & Big-O',
              description: 'Deep dive into array indexing, contiguous memory blocks, and algorithmic complexity.',
              url: 'https://www.youtube.com/watch?v=41GSinwoMYA',
              startTime: 0,
              endTime: 600,
              points: 10,
              isDeleted: false,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );

        await quizzesColl.updateOne(
          { _id: new ObjectId(qzId.toString()) },
          {
            $set: {
              _id: new ObjectId(qzId.toString()),
              type: 'QUIZ',
              name: 'DSA Concept Mastery Active Assessment',
              description: 'Quiz evaluating Arrays, Recursion, and Linked Lists.',
              details: {
                quizType: 'PRACTICE',
                maxAttempts: -1,
                passThreshold: 0.6,
                questionBankRefs: [{ bankId: qbId, count: 4 }],
                showScoreAfterSubmission: true,
                showExplanationAfterSubmission: true,
              },
              isDeleted: false,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );
      }
      videoItemId = itemsGroup?.items[0]._id;
    }

    // 6. Ensure courseSettings has isPublic: true
    await courseSettingsCollection.updateOne(
      {courseId, courseVersionId: versionId},
      {
        $set: {
          courseId,
          courseVersionId: versionId,
          settings: {
            isPublic: true,
            linearProgressionEnabled: false,
            seekForwardEnabled: true,
            proctors: {
              enabled: false,
              detectors: [
                { detectorName: 'faceRecognition', settings: { enabled: false } },
                { detectorName: 'faceCountDetection', settings: { enabled: false } },
                { detectorName: 'blurDetection', settings: { enabled: false } },
                { detectorName: 'voiceDetection', settings: { enabled: false } },
              ],
            },
          },
        },
      },
      {upsert: true},
    );

    // 7. Ensure ALL users are enrolled in this demo course so it shows under Enrolled Courses!
    const users = await userCollection.find({}).toArray();
    for (const u of users) {
      const uId = u._id as ObjectId;

      const existingEnrollment = await enrollmentCollection.findOne({
        userId: {$in: [uId, uId.toString()]},
        courseId: {$in: [courseId, courseId.toString()]},
        courseVersionId: {$in: [versionId, versionId.toString()]},
      });

      if (!existingEnrollment) {
        await enrollmentCollection.insertOne({
          userId: uId,
          courseId,
          courseVersionId: versionId,
          role: 'STUDENT',
          status: 'ACTIVE',
          enrollmentDate: new Date(),
          percentCompleted: 0,
          completedItemsCount: 0,
          isDeleted: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        await progressCollection.insertOne({
          userId: uId,
          courseId,
          courseVersionId: versionId,
          currentModule: moduleId,
          currentSection: sectionId,
          currentItem: videoItemId,
          completedItems: [],
          status: 'active',
          isDeleted: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        console.log(`[SEED] Auto-enrolled user ${u.email || u._id.toString()} in Demo Course.`);
      }
    }
  } catch (err) {
    console.error('[SEED] Error seeding demo course & enrollments:', err);
  }
};

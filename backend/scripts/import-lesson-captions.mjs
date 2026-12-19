// From backend after compiling: node scripts/import-lesson-captions.mjs VIDEO_ID captions.vtt
// Use captions timed to the source video. Append --apply only after reviewing the dry run.
import 'dotenv/config';
import {readFile} from 'node:fs/promises';
import {MongoClient, ObjectId} from 'mongodb';
import {parseCueTime, parseTimedTextFile} from '../build/modules/smartBloom/utils/Transcript.js';

const [id, file, flag] = process.argv.slice(2);
if (!ObjectId.isValid(id) || !file || (flag && flag !== '--apply')) {
  throw new Error('Expected VIDEO_ID and an SRT or WebVTT file, optionally followed by --apply.');
}
if (!process.env.DB_NAME || !process.env.DB_URL) throw new Error('Set DB_NAME and DB_URL first.');
const source = await readFile(file, 'utf8');
const client = new MongoClient(process.env.DB_URL);
try {
  const db = client.db(process.env.DB_NAME);
  const video = await db.collection('videos').findOne({_id: new ObjectId(id), isDeleted: {$ne: true}});
  if (!video) throw new Error('Video not found.');
  const start = parseCueTime(String(video.details?.startTime ?? 0));
  const end = parseCueTime(String(video.details?.endTime ?? ''));
  if (start === null || end === null || start >= end) throw new Error('Check the video time range.');
  const chunks = parseTimedTextFile(source).filter(({timestamp: [a, b]}) =>
    a >= start && b <= end && b > a);
  if (!chunks.length) throw new Error('No timed captions inside this video segment.');
  const segmentId = String(video._id);
  const doc = {
    segmentId, source: 'TRANSCRIPT', chunks,
    text: chunks.map(c => c.text).join(' ').slice(0, 8000),
    updatedAt: new Date(),
    ...(video.courseVersionId ? {courseVersionId: String(video.courseVersionId)} : {}),
  };
  console.log(video.name, segmentId, chunks.length, 'captions inside', start, 'to', end, 'seconds');
  if (flag === '--apply') {
    const result = await db.collection('segmentContext').updateOne(
      {segmentId}, {$setOnInsert: doc}, {upsert: true});
    console.log(result.upsertedCount ? 'Imported.' : 'Existing transcript preserved.');
  } else {
    console.log('Dry run. No data written.');
  }
} finally {
  await client.close();
}

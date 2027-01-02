/**
 * Lists, per course version, the modules, sections and items that resolve to
 * neither study mode nor strict mode (design D2 "Legacy both-off data"). Such
 * content could be saved before the at-least-one-mode rule existed; the app
 * now refuses to create more. Read-only: it prints and never writes, so
 * maintainers can fix what it lists from ViBe Studio.
 *
 * Run   : npx ts-node src/modules/courses/scripts/reportNoModeNodes.ts [versionId]
 * Needs : DB_URL (and DB_NAME, default "vibe") for the database to report on.
 */
import 'dotenv/config';
import {Db, MongoClient, ObjectId} from 'mongodb';
import {pathToFileURL} from 'node:url';
import {
  itemsGroupIdsOf,
  nodesWithoutMode,
  NoModeNode,
} from '../utils/modeAvailability.js';

export interface NoModeReport {
  courseId: string;
  versionId: string;
  version: string;
  nodes: NoModeNode[];
}

/** One entry per course version holding nodes without a mode. Only reads. */
export async function reportNoModeNodes(
  db: Db,
  versionId?: string,
): Promise<NoModeReport[]> {
  const versions = db.collection('newCourseVersion').find(
    {
      isDeleted: {$ne: true},
      ...(versionId ? {_id: new ObjectId(versionId)} : {}),
    },
    {projection: {courseId: 1, version: 1, courseMode: 1, modules: 1}},
  );
  const out: NoModeReport[] = [];
  for await (const version of versions) {
    const ids = itemsGroupIdsOf(version as any)
      .filter(id => ObjectId.isValid(id))
      .map(id => new ObjectId(id));
    const groups = ids.length
      ? await db
          .collection('itemsGroup')
          .find({_id: {$in: ids}})
          .toArray()
      : [];
    const nodes = nodesWithoutMode(version as any, groups as any);
    if (nodes.length) {
      out.push({
        courseId: String(version.courseId),
        versionId: String(version._id),
        version: String(version.version ?? ''),
        nodes,
      });
    }
  }
  return out;
}

async function main() {
  const uri = process.env.DB_URL;
  if (!uri) throw new Error('DB_URL not set');
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db(process.env.DB_NAME || 'vibe');
    const report = await reportNoModeNodes(db, process.argv[2]);
    for (const r of report) {
      console.log(
        `Course ${r.courseId} version ${r.versionId} (${r.version}): ${r.nodes.length}`,
      );
      for (const n of r.nodes) console.log(`  ${n.level} ${n.id} "${n.name}"`);
    }
    console.log(
      `\n${report.length} course version(s) with content in neither mode. Nothing was changed.`,
    );
  } finally {
    await client.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

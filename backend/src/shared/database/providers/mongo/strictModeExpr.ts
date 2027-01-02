/**
 * Aggregation expression for "is this item in strict mode", the pipeline twin
 * of resolveStrictMode in shared/interfaces/models.ts, for pipelines that run
 * on the courseVersion collection (so `$courseMode` is the root field).
 *
 * The course mode wins (`strict` → true, `study` → false); otherwise the most
 * specific set value of item > section > module, default true. `$ifNull` reads
 * both a missing field and a stored `null` as "inherit", like `!= null` does.
 */
export function strictModeEnabledExpr(paths: {
  item: string;
  section: string;
  module: string;
}) {
  return {
    $switch: {
      branches: [
        {case: {$eq: ['$courseMode', 'strict']}, then: true},
        {case: {$eq: ['$courseMode', 'study']}, then: false},
      ],
      default: {
        $ifNull: [
          paths.item,
          {$ifNull: [paths.section, {$ifNull: [paths.module, true]}]},
        ],
      },
    },
  };
}

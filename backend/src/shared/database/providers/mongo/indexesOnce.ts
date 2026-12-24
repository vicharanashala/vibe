const RETRY_AFTER_MS = 60_000;

/**
 * Runs `create` the first time it's needed instead of on every call.
 *
 * Repositories declare their indexes in `init()`, which runs before every
 * query. Declaring an index that exists changes nothing, but each one is still
 * a round trip to the database.
 *
 * Never rejects. These indexes only make reads faster, so a failure is logged
 * and tried again later. An unhandled rejection here would stop the process.
 * Don't use it for unique indexes the data depends on.
 */
export function indexesOnce(
  name: string,
  create: () => Promise<unknown>,
): () => Promise<void> {
  let ready: Promise<void> | null = null;
  let retryAt = 0;

  return () => {
    if (ready) return ready;
    if (Date.now() < retryAt) return Promise.resolve();
    ready = Promise.resolve()
      .then(create)
      .then(
        () => undefined,
        error => {
          console.error(`Failed to create indexes for ${name}:`, error);
          ready = null;
          retryAt = Date.now() + RETRY_AFTER_MS;
        },
      );
    return ready;
  };
}

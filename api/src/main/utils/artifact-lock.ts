/**
 * Artifact metadata and its revision live in separate MongoDB documents. Keep
 * revision-bearing reads outside the complete claim/write/response snapshot,
 * including writes made without If-Match (for example through ORBIT).
 *
 * Shared across service instances in this API process. The current deployment
 * runs one API process; multiple API processes would need shared coordination
 * or MongoDB transactions, not an independent queue in each process.
 */
const tails = new Map<string, Promise<void>>();

export async function withArtifactLock<T>(
  artifactId: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = tails.get(artifactId) ?? Promise.resolve();
  let release!: () => void;
  const turn = new Promise<void>(resolve => {
    release = resolve;
  });
  const tail = previous.then(() => turn);
  tails.set(artifactId, tail);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (tails.get(artifactId) === tail) tails.delete(artifactId);
  }
}

/** Stable ordering also handles slugs shared by distinct collection identities. */
export function withArtifactLocks<T>(
  artifactIds: string[],
  operation: () => Promise<T>
): Promise<T> {
  const ids = [...new Set(artifactIds)].sort();
  const acquire = (index: number): Promise<T> =>
    index === ids.length ? operation() : withArtifactLock(ids[index], () => acquire(index + 1));
  return acquire(0);
}

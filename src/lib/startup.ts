// A cold launch has two independent critical paths: the local player/library
// and the visible Home queries. Network maintenance is not a startup gate.
export const RESTORED_QUEUE_DELAY_MS = 1500;
export const RELEASE_SYNC_DELAY_MS = 5000;
export const RELEASE_SYNC_CONCURRENCY = 3;

export function markStartup(phase: string) {
  const name = `onde:startup:${phase}`;
  if (typeof performance !== "undefined" && !performance.getEntriesByName(name).length) {
    performance.mark(name);
  }
}

// IPC requests cannot be cancelled by AbortSignal today. Bound the number
// issued concurrently rather than spawning one request per subscription.
export async function mapInBatches<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = [];
  const size = Math.max(1, Math.floor(limit));
  for (let i = 0; i < items.length; i += size) {
    results.push(...await Promise.allSettled(items.slice(i, i + size).map(item => Promise.resolve().then(() => run(item)))));
  }
  return results;
}

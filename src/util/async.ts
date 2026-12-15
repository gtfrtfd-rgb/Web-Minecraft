// Small async helpers shared by the boot loader and tests.

export async function runConcurrent<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void> | void,
): Promise<void> {
  if (!items.length) return;
  const runnerCount = Math.max(1, Math.min(items.length, Math.floor(limit)));
  let next = 0;
  const runners: Array<Promise<void>> = [];
  for (let r = 0; r < runnerCount; r += 1) {
    runners.push((async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index], index);
      }
    })());
  }
  await Promise.all(runners);
}

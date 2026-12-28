// One change at a time per booking: a guest's click and the calendar watcher
// both read an event, decide, then write.
const tails = new Map<string, Promise<unknown>>();

export async function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const before = tails.get(id) ?? Promise.resolve();
  const run = before.then(fn, fn);
  const tail = run.catch(() => {});
  tails.set(id, tail);
  try {
    return await run;
  } finally {
    if (tails.get(id) === tail) tails.delete(id);
  }
}

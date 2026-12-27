/**
 * Work begun before it is needed (Phase 6, generation performance). Whoever awaits it gets its result or its error. Until then,
 * or when nobody does because the request ended sooner, a failure is not an unhandled rejection.
 */
export function started<T>(work: Promise<T>): Promise<T> {
  work.catch(() => undefined);
  return work;
}

/** The same for a group. */
export function allStarted<T extends Record<string, Promise<unknown>>>(work: T): T {
  Object.values(work).forEach(started);
  return work;
}

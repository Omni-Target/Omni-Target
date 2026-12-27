import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * How many requests to the database one piece of work may have under way (Phase 6, generation performance). A brief starts
 * its reads together, and the database is small. Measured on staging on 2026-12-27: with nineteen at once even the lightest
 * took five seconds and the brief's evidence ran into the eight-second statement timeout; three at once were the fastest, but
 * two large reads side by side still came close to it. So a few at once, and never two large ones.
 *
 * The others wait their turn, in the order they were made. Work outside a limit is not held up.
 */
interface Limit { free: number; largeRunning: boolean; waiting: Array<{ large: boolean; go: () => void }> }
const limits = new AsyncLocalStorage<Limit>();

/** The reads that cost the database most: the product with every other product's name, the store's snapshot, and every order's interests. */
const LARGE: ReadonlySet<string> = new Set(["brief_evidence_source", "shop_insights", "product_interest_evidence"]);

export const withDatabaseLimit = <T>(atOnce: number, work: () => Promise<T>): Promise<T> => limits.run({ free: atOnce, largeRunning: false, waiting: [] }, work);

/** Lets everything begin that may, first come first served. A large read that must wait lets the small ones behind it pass. */
function admit(limit: Limit): void {
  for (let next = 0; limit.free > 0 && next < limit.waiting.length;) {
    const { large, go } = limit.waiting[next];
    if (large && limit.largeRunning) { next += 1; continue; }
    limit.waiting.splice(next, 1);
    limit.free -= 1;
    if (large) limit.largeRunning = true;
    go();
  }
}

/** Makes the request when it is its turn. Its turn ends with the answer's first byte: the database is done by then. */
export async function inDatabaseTurn<T>(name: string, request: () => Promise<T>): Promise<T> {
  const limit = limits.getStore();
  if (!limit) return request();
  const large = LARGE.has(name);
  await new Promise<void>((go) => { limit.waiting.push({ large, go }); admit(limit); });
  try {
    return await request();
  } finally {
    limit.free += 1;
    if (large) limit.largeRunning = false;
    admit(limit);
  }
}

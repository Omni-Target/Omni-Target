import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What a request does and for how long (Phase 6, generation performance). A request that wants to know opens a recorder;
 * the database client, the model gateway and the callers of other services then report each operation to it by name.
 * Outside such a request nothing is recorded and nothing is slower.
 *
 * A name is a function's, a table's or a step's. Never an argument, an address, an amount or any text.
 */
export type OperationKind = "db" | "meta" | "rates" | "media" | "model";

export interface OperationRecorder {
  /** Starts timing an operation, and returns what ends it. Operations may overlap. */
  operation(kind: OperationKind, name: string): () => void;
}

const recorder = new AsyncLocalStorage<OperationRecorder>();
const nothing = () => undefined;

export const recordingOperations = <T>(into: OperationRecorder, work: () => Promise<T>): Promise<T> => recorder.run(into, work);

/** Null outside a request that records. */
export const operationStarted = (kind: OperationKind, name: string): (() => void) | null => recorder.getStore()?.operation(kind, name) ?? null;

/** Times the work, however it ends. */
export async function timed<T>(kind: OperationKind, name: string, work: () => Promise<T>): Promise<T> {
  const end = operationStarted(kind, name) ?? nothing;
  try {
    return await work();
  } finally {
    end();
  }
}

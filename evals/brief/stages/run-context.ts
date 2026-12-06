// Per-case state for the run stage. The brief route runs unchanged; the mocks and the guarded SDK read the case they
// belong to from this AsyncLocalStorage, so several cases can run at once without sharing state.
import { AsyncLocalStorage } from "node:async_hooks";

export interface AttemptRecord {
  attempt_id: string;
  case_key: string;
  step: string;
  model_requested: string;
  model_served: string | null;
  input_tokens_counted: number | null;
  max_tokens: number | null;
  reserved_micros: number;
  settled_micros: number;
  outcome: "ok" | "error" | "refused";
  stop_reason: string | null;
  usage: Record<string, unknown> | null;
  latency_ms: number | null;
  error: string | null;
  started_at: string;
}

export interface CaseContext {
  caseKey: string;
  snapshot: unknown;
  /** What brief_evidence_source returns for the case's product (Phase 6, task 4). */
  evidenceSource?: unknown;
  attemptCounter: number;
  attempts: AttemptRecord[];
  rawOutputs: Array<{ attempt_id: string; content: unknown }>;
  appUsage: unknown[];
  commit: Record<string, unknown> | null;
}

export const caseStorage = new AsyncLocalStorage<CaseContext>();

export function currentCase(): CaseContext {
  const context = caseStorage.getStore();
  if (!context) throw new Error("model call outside an evaluation case");
  return context;
}

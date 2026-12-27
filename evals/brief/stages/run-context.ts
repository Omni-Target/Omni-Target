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
  /** The case's brand voice, or none; and the limits Meta's rules set for its product. */
  voice?: { avoided_words: string[]; default_tone: string | null } | null;
  meta?: { text_rules: string[]; minimum_age: number | null } | null;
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

/** The app's own generation records (@/platform/ai/records), one per attempt, kept beside the guard's attempts instead of in the database. */
export const localRecords = {
  insertAttempt: async (row: Record<string, unknown>) => {
    const { caseKey, appUsage } = currentCase();
    const id = `${caseKey}:r${appUsage.length + 1}`;
    appUsage.push({ id, ...row });
    return id;
  },
  settleAttempt: async (id: string | null, outcome: string, failedRuleIds: string[] | null) => {
    const row = currentCase().appUsage.find((item) => (item as { id?: string }).id === id) as Record<string, unknown> | undefined;
    if (row && row.outcome === "ok") Object.assign(row, { outcome, failed_rule_ids: failedRuleIds });
  },
};

/** The guard's attempts with what the app made of each answer. A case's calls follow one another, so both lists are in the same order. */
export const attemptRecords = ({ attempts, appUsage }: CaseContext) =>
  attempts.map((attempt, index) => ({ ...attempt, app_outcome: (appUsage[index] as { outcome?: string } | undefined)?.outcome ?? null }));

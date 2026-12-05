import "server-only";
import { createLogger } from "@/platform/logger";
import { supabaseAdmin } from "@/platform/supabase";
import type { AttemptOutcome, AttemptRecord } from "./attempts";

/**
 * Generation records (Phase 6, task 3; D5, migration 0065): one `api_usage_log` row per model attempt, failures and
 * timeouts included. Rows hold identifiers, versions, token counts, cost, latency, stop reason and outcome, never copy or
 * product text. A failed write is logged and never fails the generation itself.
 */
const log = createLogger({ job: "generation-records" });

export async function insertAttempt(row: AttemptRecord): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.from("api_usage_log").insert(row).select("id").single();
    if (error) {
      log.error("generation record not written", { requestId: row.request_id, step: row.step, attempt: row.attempt, code: error.code });
      return null;
    }
    return (data as { id: string }).id;
  } catch (error) {
    log.error("generation record not written", { requestId: row.request_id, step: row.step, attempt: row.attempt, error: String(error) });
    return null;
  }
}

/**
 * Narrows an attempt the model completed (`ok`) to the verdict on its output, such as `output_invalid` or
 * `claims_unsupported`. Only an `ok` row changes, so a model failure is never overwritten.
 */
export async function settleAttempt(id: string | null, outcome: AttemptOutcome, failedRuleIds: string[] | null = null): Promise<void> {
  if (!id || outcome === "ok") return;
  try {
    const { error } = await supabaseAdmin.from("api_usage_log")
      .update({ outcome, failed_rule_ids: failedRuleIds })
      .eq("id", id)
      .eq("outcome", "ok");
    if (error) log.error("generation record not settled", { id, outcome, code: error.code });
  } catch (error) {
    log.error("generation record not settled", { id, outcome, error: String(error) });
  }
}

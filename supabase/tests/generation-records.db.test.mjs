/**
 * Real Postgres tests for generation records (Phase 6, task 3; migrations 0065 and 0074): api_usage_log takes one row per model
 * attempt as src/platform/ai/gateway.ts writes it, success or failure; rows written before this task stay valid; the
 * table rejects unknown steps, outcomes and tiers, a third attempt, prompt text in place of a hash, negative measures and
 * an incomplete record; the verdict on an attempt narrows only an `ok` row; account deletion still clears the user;
 * browser roles cannot read or write. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 4 });
afterAll(() => pool.end());
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
async function as(role, sql, params) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return rows;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const workspace = async (owner) => (await one("insert into public.workspaces (owner_clerk_user_id) values ($1) returning id", [owner])).id;

/** A row exactly as the gateway's insertAttempt writes it (src/platform/ai/attempts.ts AttemptRecord). */
const attemptRow = (overrides = {}) => ({
  request_id: randomUUID(),
  workspace_id: null,
  user_id: `user_${tag()}`,
  feature: "copy",
  step: "copy",
  attempt: 1,
  tier: "sonnet",
  model_requested: "model-under-test",
  model: "model-under-test",
  routing_version: "routing-test",
  prompt_version: "sha256:0123456789abcdef",
  price_version: "prices-test",
  input_tokens: 1200,
  output_tokens: 800,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
  total_tokens: 2000,
  cost_usd: 0.0104,
  latency_ms: 9123,
  stop_reason: "end_turn",
  outcome: "ok",
  failed_rule_ids: null,
  ...overrides,
});

/** Inserts as the service role, the only role the application writes with. */
async function insert(row) {
  const columns = Object.keys(row);
  const sql = `insert into public.api_usage_log (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning id`;
  return (await as("service_role", sql, columns.map((c) => row[c])))[0].id;
}
/** The gateway's settleAttempt: only an `ok` row takes the verdict. */
const settle = (id, outcome, rules = null) =>
  as("service_role", "update public.api_usage_log set outcome = $2, failed_rule_ids = $3 where id = $1 and outcome = 'ok' returning id", [id, outcome, rules]);

describe("generation records (0065)", () => {
  it("records every attempt of a request, failures and timeouts included, with no text", async () => {
    const owner = `user_${tag()}`;
    const ws = await workspace(owner);
    const requestId = randomUUID();
    const base = { request_id: requestId, workspace_id: ws, user_id: owner };
    await insert(attemptRow({ ...base, outcome: "model_unavailable", model: null, stop_reason: null, input_tokens: null, output_tokens: null,
      cache_creation_input_tokens: null, cache_read_input_tokens: null, total_tokens: null, cost_usd: null, latency_ms: 412 }));
    await insert(attemptRow({ ...base, attempt: 2 }));
    await insert(attemptRow({ ...base, feature: "targeting", step: "targeting", stop_reason: "tool_use" }));
    await insert(attemptRow({ ...base, feature: "hooks_recovery", step: "hooks_recovery", outcome: "model_timeout", model: null, stop_reason: null,
      input_tokens: null, output_tokens: null, cache_creation_input_tokens: null, cache_read_input_tokens: null, total_tokens: null, cost_usd: null, latency_ms: 30000 }));

    const rows = await q("select step, attempt, outcome, model, workspace_id from public.api_usage_log where request_id = $1 order by created_at, step, attempt", [requestId]);
    expect(rows.map((r) => [r.step, r.attempt, r.outcome])).toEqual(expect.arrayContaining([
      ["copy", 1, "model_unavailable"], ["copy", 2, "ok"], ["targeting", 1, "ok"], ["hooks_recovery", 1, "model_timeout"],
    ]));
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.workspace_id === ws)).toBe(true);

    // No column can hold copy or product text: everything is an identifier, a version, a number or a code.
    const textColumns = await q(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'api_usage_log' and data_type in ('text', 'character varying') order by column_name`);
    expect(textColumns.map((c) => c.column_name)).toEqual([
      "feature", "model", "model_requested", "outcome", "price_version", "prompt_version", "routing_version", "step", "stop_reason", "tier", "user_id",
    ]);
  });

  it("finds a request's attempts by index", async () => {
    const index = await one("select indexdef from pg_indexes where schemaname = 'public' and indexname = 'api_usage_log_request_idx'");
    expect(index.indexdef).toMatch(/\(request_id\) WHERE \(request_id IS NOT NULL\)/);
  });

  it("keeps rows written before this task valid, and accepts them still", async () => {
    const id = await insert({ user_id: `user_${tag()}`, feature: "brief_generation", input_tokens: 1, output_tokens: 2, total_tokens: 3, model: "legacy-model" });
    const row = await one("select step, request_id, outcome from public.api_usage_log where id = $1", [id]);
    expect(row).toEqual({ step: null, request_id: null, outcome: null });
  });

  it("records the final read, and its reversal keeps those rows and lets them change (0074)", async () => {
    const file = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    const id = await insert(attemptRow({ feature: "final_read", step: "final_read", tier: "opus" }));
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(file("0074_final_read_step.down.sql"));
      const { rows } = await client.query("update public.api_usage_log set user_id = null where id = $1 returning step, feature, total_tokens", [id]);
      expect(rows).toEqual([{ step: null, feature: "final_read", total_tokens: 2000 }]);
      await client.query("savepoint refused");
      await expect(client.query("update public.api_usage_log set step = 'final_read' where id = $1", [id])).rejects.toMatchObject({ constraint: "api_usage_log_step_known" });
      await client.query("rollback to savepoint refused");
      await client.query(file("0074_final_read_step.sql"));
      await client.query("update public.api_usage_log set step = 'final_read' where id = $1", [id]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it.each([
    ["an unknown step", { step: "summary", feature: "summary" }, "api_usage_log_step_known"],
    ["a third attempt", { attempt: 3 }, "api_usage_log_attempt_bounded"],
    ["attempt zero", { attempt: 0 }, "api_usage_log_attempt_bounded"],
    ["an unknown tier", { tier: "other" }, "api_usage_log_tier_known"],
    ["an unknown outcome", { outcome: "failed" }, "api_usage_log_outcome_known"],
    ["prompt text in place of its hash", { prompt_version: "You are a copywriter" }, "api_usage_log_prompt_version_hash"],
    ["a negative cost", { cost_usd: -0.01 }, "api_usage_log_measures_non_negative"],
    ["a negative latency", { latency_ms: -1 }, "api_usage_log_measures_non_negative"],
    ["a record without its request", { request_id: null }, "api_usage_log_generation_record_complete"],
    ["a record without its outcome", { outcome: null }, "api_usage_log_generation_record_complete"],
    ["a record without its versions", { routing_version: null }, "api_usage_log_generation_record_complete"],
    ["a feature that is not the step", { feature: "brief_generation" }, "api_usage_log_generation_record_complete"],
  ])("rejects %s", async (_label, overrides, constraint) => {
    await expect(insert(attemptRow(overrides))).rejects.toMatchObject({ code: "23514", constraint });
  });

  it("rejects a workspace that does not exist", async () => {
    await expect(insert(attemptRow({ workspace_id: randomUUID() }))).rejects.toMatchObject({ code: "23503" });
  });

  it("narrows only an ok attempt to the verdict on its output, never a model failure", async () => {
    const ok = await insert(attemptRow());
    expect(await settle(ok, "claims_unsupported", ["claim.unsupported"])).toHaveLength(1);
    expect(await one("select outcome, failed_rule_ids from public.api_usage_log where id = $1", [ok]))
      .toEqual({ outcome: "claims_unsupported", failed_rule_ids: ["claim.unsupported"] });

    const failed = await insert(attemptRow({ outcome: "model_refused", stop_reason: "refusal" }));
    expect(await settle(failed, "output_invalid")).toHaveLength(0);
    expect((await one("select outcome from public.api_usage_log where id = $1", [failed])).outcome).toBe("model_refused");
  });

  it("clears the user on account deletion and keeps the attempt's measures", async () => {
    const owner = `user_${tag()}`;
    const id = await insert(attemptRow({ user_id: owner }));
    await as("service_role", "select public.delete_user_data($1)", [owner]);
    const row = await one("select user_id, step, outcome, cost_usd from public.api_usage_log where id = $1", [id]);
    expect(row).toEqual({ user_id: null, step: "copy", outcome: "ok", cost_usd: "0.010400" });
  });

  it("is closed to browser roles", async () => {
    const id = await insert(attemptRow());
    for (const role of ["anon", "authenticated"]) {
      await expect(as(role, "select id from public.api_usage_log where id = $1", [id])).rejects.toMatchObject({ code: "42501" });
      await expect(as(role, "insert into public.api_usage_log (feature) values ('copy')")).rejects.toMatchObject({ code: "42501" });
    }
  });
});

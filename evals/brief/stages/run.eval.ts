// @vitest-environment node
// Phase 6 Task 2, run stage: drive the brief route exactly as it is on staging (POST /api/campaigns/generate, unmodified)
// over the common dataset. Only its I/O is substituted: auth, credits, the stored snapshot, the product's mirror rows
// (Phase 6, task 4), the policy service, economics, the assessment, the commit and the generation records (Phase 6, task 3) are captured locally; exchange rates use the app's own
// fallback table; and the SDK client is the guarded subclass, so every model attempt is counted, reserved and settled. Runs only inside the
// contained run container (bin/eval.sh run), whose only reachable destination is api.anthropic.com:443.
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { CALL_TIMEOUT_MS, DATASET_VERSION, EVAL_CONFIG_VERSION, RUN_CONCURRENCY } from "../config.mjs";
import { evidenceSourceFor, loadCases, requestBodyFor, snapshotFor } from "../dataset/build.mjs";
import { PRICE_TABLE } from "../lib/prices.mjs";
import { createSpendGuard } from "../lib/spend-guard.mjs";
import { configureGuardRuntime } from "./guarded-anthropic";
import { copyThinking, paidFrom } from "./routing";
import { attemptRecords, caseStorage, currentCase, type CaseContext } from "./run-context";

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  const { makeGuardedClass } = await import("./guarded-anthropic");
  const Guarded = makeGuardedClass(actual.default);
  return { ...actual, default: Guarded, Anthropic: Guarded };
});
// The app's own model settings, or its candidate without thinking for the copy (EVAL_THINKING=off; performance step 3).
vi.mock("@/platform/ai/models", async (importOriginal) => {
  const { copyThinking: chosen, routed } = await import("./routing");
  return routed(await importOriginal<typeof import("@/platform/ai/models")>(), chosen(process.env.EVAL_THINKING));
});
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: "eval-user" }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));
vi.mock("@/modules/credits/ledger", () => ({ creditStatusFor: async () => ({ workspaceId: "eval-workspace", isUnlimited: true, balance: 1 }) }));
vi.mock("@/modules/campaigns/repository", () => ({ getGenerationReceipt: async () => null, getCampaign: async () => null, getBriefVersions: async () => [] }));
// Every case's product may be advertised (Phase 6, task 6: a brief is written for no other). No figure and no guidance is invented.
vi.mock("@/modules/economics/brief-run", () => ({ economicsForBrief: async () => ({ version: 1, status: "computed", verdict: "PILOT", currency: null, reasons: [], notes: [] }) }));
vi.mock("@/modules/intelligence/assessment-service", () => ({
  assessmentForBrief: async () => ({ version: 1, status: "assessed", verdict: "PILOT", market: null, readiness: { status: "READY", holds_budget: false, explanation: "", checks: [] }, guidance: null }),
}));
// The Meta gate (OT-ONEOFF-01) runs over a policy service that allows every case, with the limits the case names: this evaluation
// measures the writing under those limits, not the policy decision, and the dataset's products have no policy record.
vi.mock("@/modules/policy/service", async () => {
  const { assessed, minAge, textRule } = await import("@/modules/meta-gate/__fixtures__/policy");
  const { currentCase: active } = await import("./run-context");
  const limits = () => { const { meta } = active(); return [...(meta?.text_rules ?? []).map((rule) => textRule(rule)), ...(meta?.minimum_age ? [minAge(meta.minimum_age)] : [])]; };
  return { defaultPolicyServiceDeps: () => ({}), policyChannelReadiness: async () => ({ kind: "ready" }), assessProductPolicy: async () => assessed({ constraints: limits() }) };
});
vi.mock("@/modules/intelligence/repository", () => ({ shopAssessmentContext: async () => ({ context: null }) }));
// What the route reads at once, without a database: the snapshot and the credits as above. Economics and the assessment are given.
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: async () => ({ workspace_id: "eval-workspace", status: "active", shop_domain: "eval.invalid" }) }));
vi.mock("@/modules/workspaces/brand-voice", async () => {
  const { DEFAULT_BRAND_VOICE, parseBrandVoice } = await import("@/modules/creative/brand-voice");
  const { currentCase: active } = await import("./run-context");
  return {
    brandVoiceFor: async () => {
      const { voice } = active();
      if (!voice) return DEFAULT_BRAND_VOICE;
      const parsed = parseBrandVoice({ emDashesAllowed: false, avoidedWords: voice.avoided_words, defaultTone: voice.default_tone });
      if (!parsed.ok) throw new Error(`the case's brand voice is invalid: ${parsed.error}`);
      return parsed.voice;
    },
  };
});
vi.mock("@/lib/campaigns/brief-reads", async () => {
  const { loadStoreInsights } = await import("@/modules/insights/read");
  const { creditStatusFor } = await import("@/modules/credits/ledger");
  return {
    startStoreReads: (userId: string) => ({ shopDomain: "eval.invalid", shopKey: Promise.resolve(1), insights: loadStoreInsights(userId), credits: creditStatusFor(userId) }),
    startProductReads: async () => null,
  };
});
vi.mock("@/modules/insights/read", async () => {
  const { currentCase: active } = await import("./run-context");
  return {
    loadStoreSnapshot: async () => active().snapshot,
    loadStoreInsights: async () => ({
      connected: true, shopDomain: "eval.invalid", shopKey: 1, data: active().snapshot, computedAt: null, grantedScopes: [],
    }),
  };
});
// The product's mirror rows, as brief_evidence_source returns them for the workspace's own product (task 4).
vi.mock("@/modules/briefs/evidence-package/repository", async () => {
  const { currentCase: active } = await import("./run-context");
  return {
    loadEvidenceSource: async (workspaceId: string, _userId: string, productId: number) => {
      const source = active().evidenceSource as { workspace_id: string; product: { shopify_id: number } } | undefined;
      return source && source.workspace_id === workspaceId && source.product.shopify_id === productId ? source : null;
    },
    loadStoredEvidencePackage: async () => null,
    storeEvidencePackage: async (_workspaceId: string, _userId: string, _productId: number, sealed: { sha256: string }) => ({ sha256: sealed.sha256, created: true }),
  };
});
// The app's own generation records, one per attempt, kept beside the guard's attempts instead of in the database.
vi.mock("@/platform/ai/records", async () => (await import("./run-context")).localRecords);
vi.mock("@/lib/db", async () => {
  const { currentCase: active } = await import("./run-context");
  return {
    isBriefRegenerationCommitReady: async () => true,
    commitBriefGeneration: async (params: Record<string, unknown>) => {
      active().commit = params;
      return { campaignId: "eval-campaign", versionId: "eval-version", evaluation: true };
    },
    getExchangeRateCache: async () => null,
  };
});
vi.mock("@/lib/exchange-rates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/exchange-rates")>();
  return { ...actual, fetchExchangeRateSnapshot: async () => ({ rates: actual.FALLBACK_RATES, source: "fallback", fetched_at: null }) };
});

const env = process.env;
const required = (name: string) => {
  const value = env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

function failureCategory(status: number, error: string | null, context: CaseContext, code: string | null = null) {
  if (status === 200) return "accepted";
  if (status === 400 && error === "invalid_request") return "request_refused";
  if (code === "product_not_found" || code === "product_not_eligible" || code === "eligibility_unavailable") return code;
  const attempts = context.attempts;
  if (attempts.some((attempt) => attempt.outcome === "refused")) return "spend_guard_refused";
  if (attempts.some((attempt) => attempt.stop_reason === "refusal")) return "model_refusal";
  if (attempts.some((attempt) => attempt.stop_reason === "max_tokens")) return "output_truncated";
  if (attempts.some((attempt) => attempt.outcome === "error" && /timeout|timed out/i.test(attempt.error ?? ""))) return "model_timeout";
  if (attempts.some((attempt) => attempt.outcome === "error")) return "model_api_error";
  if (code === "style_rules_failed") return "style_rules_failed";
  if (status === 422) return "copy_claims_failed_validation";
  const lastStep = attempts.at(-1)?.step;
  if (code === "output_invalid" && lastStep === "targeting") return "targeting_unusable";
  if (code === "output_invalid" && lastStep === "hooks_recovery") return "hooks_unusable";
  if (code === "output_invalid" || (status === 500 && /Copy generation failed/.test(error ?? ""))) return "copy_invalid_output";
  if (status === 502 && /hooks/i.test(error ?? "")) return "hooks_unusable";
  if (status === 502 && /targeting/i.test(error ?? "")) return "targeting_unusable";
  return `http_${status}`;
}

async function pool<T>(items: T[], size: number, worker: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await worker(items[next++]);
  }));
}

it("runs the brief-generation baseline over the common dataset", async () => {
  const runId = required("EVAL_RUN_ID");
  const outDir = required("EVAL_OUT_DIR");
  const thinking = copyThinking(env.EVAL_THINKING);
  paidFrom(thinking, env.EVAL_TASK);
  const guard = createSpendGuard({ journalPath: required("EVAL_JOURNAL") });
  const meta = {
    run_id: runId, task: env.EVAL_TASK ?? "task2", model: "claude-sonnet-5", dataset: env.EVAL_DATASET || "common", dataset_version: DATASET_VERSION,
    config_version: EVAL_CONFIG_VERSION, price_version: PRICE_TABLE.version, copy_thinking: thinking, source_commit: env.EVAL_SOURCE_COMMIT ?? "unknown",
    call_timeout_ms: CALL_TIMEOUT_MS, sdk_retries: 0, started_at: new Date().toISOString(),
  };
  guard.startRun({ run_id: runId, task: meta.task, meta });
  configureGuardRuntime({ guard, runId, timeoutMs: CALL_TIMEOUT_MS, context: currentCase });

  const { POST } = await import("@/app/api/campaigns/generate/route");

  const filter = env.EVAL_CASE_FILTER ? new RegExp(env.EVAL_CASE_FILTER) : null;
  const cases = loadCases({ stagingPath: env.EVAL_STAGING_FIXTURES }).filter((evalCase) => !filter || filter.test(evalCase.id));
  const reps = (kind: string) => Number(kind === "staging" ? env.EVAL_REPS_STAGING ?? 1 : env.EVAL_REPS_SYNTHETIC ?? 1);
  const jobs = cases.flatMap((evalCase) => Array.from({ length: reps(evalCase.kind) }, (_, index) => ({ evalCase, rep: index + 1 })))
    .slice(0, Number(env.EVAL_MAX_CASES ?? Number.POSITIVE_INFINITY));

  mkdirSync(join(outDir, "raw"), { recursive: true });
  let stopped = false;
  await pool(jobs, Number(env.EVAL_CONCURRENCY ?? RUN_CONCURRENCY), async ({ evalCase, rep }) => {
    const caseKey = `${evalCase.id}#${rep}`;
    if (stopped) {
      appendFileSync(join(outDir, "outputs.jsonl"), `${JSON.stringify({ case_id: evalCase.id, rep, kind: evalCase.kind, status: 0, failure_category: "not_run_budget_stop" })}\n`);
      return;
    }
    const snapshot = snapshotFor(evalCase);
    const evidenceSource = evidenceSourceFor(evalCase, { workspaceId: "eval-workspace", shopKey: 1 });
    const { body, dropped } = requestBodyFor(evalCase, randomUUID());
    const context: CaseContext = { caseKey, snapshot, evidenceSource, voice: evalCase.voice, meta: evalCase.meta, attemptCounter: 0, attempts: [], rawOutputs: [], appUsage: [], commit: null };
    const started = Date.now();
    let status = -1;
    let reply: Record<string, unknown> = {};
    await caseStorage.run(context, async () => {
      try {
        const response = await POST(new Request("http://eval.invalid/api/campaigns/generate", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        }));
        status = response.status;
        reply = await response.json();
      } catch (error) {
        reply = { error: `harness: ${(error as Error).message}` };
      }
    });
    if (context.attempts.some((attempt) => /run_not_open|task_allocation|run_limit|phase_limit|journal_/.test(attempt.error ?? ""))) stopped = true;

    const commit = context.commit as { p_copy?: Record<string, string | null>; p_response?: Record<string, unknown>; p_context?: { aiInsights?: { targeting?: { age_min?: number } }; corrections?: { corrected?: Array<{ field: string; ruleIds: string[] }>; kept?: Array<{ field: string; reason: string; claims: unknown[] }>; omitted?: Array<{ what: string }> } }; p_evidence?: { sha256?: string } | null } | null;
    const copy = commit?.p_copy ? {
      headline: commit.p_copy.headline, primaryText: commit.p_copy.primary_text, description: commit.p_copy.description,
      cta: commit.p_copy.cta, copywriterNote: commit.p_copy.copywriter_note, angleUsed: commit.p_response?.angleUsed ?? null,
    } : null;
    const steps = context.attempts.reduce<Record<string, number>>((counts, attempt) => ({ ...counts, [attempt.step]: (counts[attempt.step] ?? 0) + 1 }), {});
    const error = typeof reply.error === "string" ? reply.error : null;
    const record = {
      case_id: evalCase.id, rep, kind: evalCase.kind, refs: evalCase.refs, status, error, browser_fields_not_sent: dropped,
      evidence_package_sha256: commit?.p_evidence?.sha256 ?? null,
      failure_category: failureCategory(status, error, context, typeof reply.code === "string" ? reply.code : null), latency_ms: Date.now() - started,
      copy, hooks: commit?.p_response?.creative_hooks ?? null,
      steps, copy_first_pass: status === 200 && !steps.copy_retry, hooks_recovered: Boolean(steps.hooks_recovery),
      // What the correction could not fix, and the brief went out without (merchant-led revision, 2026-12-26).
      // Performance step 3: the fields a correction was asked for, and the lines it kept with the reason code accepted.
      corrected: commit?.p_context?.corrections?.corrected ?? null,
      kept: commit?.p_context?.corrections?.kept ?? null,
      omissions: commit?.p_context?.corrections?.omitted?.map((one) => one.what) ?? null,
      // The audience's minimum age, for a case whose product Meta's rules restrict.
      age_min: commit?.p_context?.aiInsights?.targeting?.age_min ?? null,
      cost_micros: context.attempts.reduce((sum, attempt) => sum + attempt.settled_micros, 0),
      reserved_micros: context.attempts.reduce((sum, attempt) => sum + attempt.reserved_micros, 0),
      stop_reasons: context.attempts.map((attempt) => attempt.stop_reason),
    };
    appendFileSync(join(outDir, "outputs.jsonl"), `${JSON.stringify(record)}\n`);
    for (const attempt of attemptRecords(context)) appendFileSync(join(outDir, "attempts.jsonl"), `${JSON.stringify(attempt)}\n`);
    for (const raw of context.rawOutputs) writeFileSync(join(outDir, "raw", `${raw.attempt_id.replace(/[^\w.#-]/g, "_")}.json`), JSON.stringify(raw.content));
    writeFileSync(join(outDir, "raw", `${caseKey.replace(/[^\w.#-]/g, "_")}.app-usage.json`), JSON.stringify(context.appUsage));
  });

  const end = guard.endRun({ run_id: runId }) as { totals?: unknown };
  writeFileSync(join(outDir, "run.json"), JSON.stringify({ ...meta, finished_at: new Date().toISOString(), jobs: jobs.length, stopped, totals: end.totals ?? null }, null, 2));
  expect(jobs.length).toBeGreaterThan(0);
});

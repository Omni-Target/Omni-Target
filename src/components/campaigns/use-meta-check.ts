"use client";

import { useCallback, useState } from "react";
import type { MetaEligibility, MetaQuestion } from "@/lib/meta-eligibility";

/** Null: the check is not offered on this deployment (POLICY_OWNER_API_ENABLED is off), so there is nothing to show. */
export type MetaCheckResult = MetaEligibility | null;

/** Where a finished check is kept while the page is open, so a product's page can show what was found. */
export const metaCheckKey = (productId: string | number) => ["meta-check", String(productId)] as const;

async function post(path: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}
/** `code`: the server's own name for what went wrong, when it gave one. */
export class MetaCheckError extends Error { constructor(message: string, readonly code: string | null) { super(message); } }
const messageOf = (data: Record<string, unknown>, fallback: string) => (typeof data.error === "string" ? data.error : fallback);

export async function fetchMetaCheck(productId: number): Promise<MetaCheckResult> {
  const { status, data } = await post("/api/policy/eligibility", { product_id: productId });
  if (status === 503 && data.code === "feature_not_enabled") return null;
  if (status !== 200) throw new MetaCheckError(messageOf(data, "We couldn't check this product against Meta's rules. Please try again."), typeof data.code === "string" ? data.code : null);
  return data as unknown as MetaEligibility;
}

/**
 * Records the answers one at a time, in the order shown. An answer can settle the matter before the next one: a question
 * that is no longer asked is left out, and the check afterwards says where the product stands.
 */
export async function sendMetaAnswers(productId: number, check: MetaEligibility, answers: ReadonlyArray<{ question: MetaQuestion; values: string[] }>): Promise<void> {
  for (const { question, values } of answers) {
    const { status, data } = await post("/api/policy/answers", {
      product_id: productId, channel: "meta", question_id: question.question_id, question_version: question.question_version, answer: values,
      evidence_package_sha256: check.evidence_package_sha256, fact_fingerprint: question.fact_fingerprint,
    });
    if (status === 201 || data.code === "policy_question_not_actionable") continue;
    throw new Error(messageOf(data, "Your answer could not be saved. Please try again."));
  }
}

export async function withdrawMetaAnswer(productId: number, questionId: string): Promise<void> {
  const { status, data } = await post("/api/policy/answers/revoke", { product_id: productId, question_id: questionId });
  if (status >= 300 && data.code !== "policy_answer_already_revoked") throw new Error(messageOf(data, "Your answer could not be withdrawn. Please try again."));
}

/** The product being checked and what was found. Every action ends with a fresh check, so the page never shows an old outcome. */
export function useMetaCheck() {
  const [productId, setProductId] = useState<number | null>(null);
  const [check, setCheck] = useState<MetaEligibility | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(async (id: number, before?: () => Promise<void>): Promise<MetaCheckResult> => {
    setBusy(true);
    setError("");
    try {
      let failure: unknown = null;
      await before?.().catch((reason) => { failure = reason; });
      const found = await fetchMetaCheck(id);
      setProductId(id);
      setCheck(found);
      if (failure) throw failure;
      return found;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Something went wrong. Please try again.");
      throw reason;
    } finally {
      setBusy(false);
    }
  }, []);

  const quietly = (work: Promise<unknown>) => void work.catch(() => undefined); // the error is shown
  return {
    productId, check, busy, error, run,
    recheck: () => { if (productId !== null) quietly(run(productId)); },
    answer: (answers: Array<{ question: MetaQuestion; values: string[] }>) => {
      if (productId !== null && check) quietly(run(productId, () => sendMetaAnswers(productId, check, answers)));
    },
    withdraw: (questionId: string) => { if (productId !== null) quietly(run(productId, () => withdrawMetaAnswer(productId, questionId))); },
    clear: useCallback(() => { setProductId(null); setCheck(null); setError(""); }, []),
  };
}

"use client";

import type { MetaCategoryName, MetaEligibility, MetaQuestion } from "@/lib/meta-eligibility";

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

export interface GivenAnswer { question: MetaQuestion | MetaCategoryName; values: string[] }

/**
 * Records the answers one at a time, in the order shown. An answer can settle the matter before the next one: a question
 * that is no longer asked is left out, and the check afterwards says where the product stands.
 */
export async function sendMetaAnswers(productId: number, check: MetaEligibility, answers: readonly GivenAnswer[]): Promise<void> {
  for (const { question, values } of answers) {
    const { status, data } = await post("/api/policy/answers", {
      product_id: productId, channel: "meta", question_id: question.question_id, question_version: question.question_version, answer: values,
      evidence_package_sha256: check.evidence_package_sha256, fact_fingerprint: question.fact_fingerprint,
    });
    if (status === 201 || data.code === "policy_question_not_actionable") continue;
    throw new MetaCheckError(messageOf(data, "Your answer could not be saved. Please try again."), typeof data.code === "string" ? data.code : null);
  }
}

export async function withdrawMetaAnswer(productId: number, questionId: string): Promise<void> {
  const { status, data } = await post("/api/policy/answers/revoke", { product_id: productId, question_id: questionId });
  if (status >= 300 && data.code !== "policy_answer_already_revoked") throw new MetaCheckError(messageOf(data, "Your answer could not be withdrawn. Please try again."), typeof data.code === "string" ? data.code : null);
}

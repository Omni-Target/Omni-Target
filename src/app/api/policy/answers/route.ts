import { z } from "zod";
import { recordPolicyAnswer } from "@/modules/policy/owner";
import { ownerBody, ownerResponse, ownerSession } from "../_shared/owner-route";

/**
 * POST /api/policy/answers (Phase 6.5, task 6.5-5). Record the owner's answer to a policy question about one of their
 * products: option values only, for the question's current version, repeating the package SHA-256 and the question's
 * fact fingerprint from GET /api/policy/questions. A new answer supersedes the question's current one; nothing is
 * overwritten. The fingerprint is recomputed on the server, and the answer's validity is set by the question.
 */
const BODY = z.strictObject({
  product_id: z.number().int().positive().refine(Number.isSafeInteger),
  channel: z.string().max(32),
  question_id: z.string().max(64),
  question_version: z.number().int().positive(),
  answer: z.array(z.string().max(64)).min(1).max(64),
  evidence_package_sha256: z.string().max(64),
  fact_fingerprint: z.string().max(64),
});

export async function POST(request: Request) {
  const owner = await ownerSession({ action: "policy:answers", limit: 120 });
  if (!owner.ok) return owner.response;
  const parsed = await ownerBody(request, BODY);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const result = await recordPolicyAnswer(owner.session, {
    productId: body.product_id, channel: body.channel, questionId: body.question_id, questionVersion: body.question_version, answer: body.answer,
    evidencePackageSha256: body.evidence_package_sha256, factFingerprint: body.fact_fingerprint,
  });
  return ownerResponse(result, 201);
}

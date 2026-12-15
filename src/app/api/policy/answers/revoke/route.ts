import { z } from "zod";
import { revokePolicyAnswer } from "@/modules/policy/owner";
import { ownerBody, ownerResponse, ownerSession } from "../../_shared/owner-route";

/**
 * POST /api/policy/answers/revoke (Phase 6.5, task 6.5-5). Revoke the owner's current answer to a question about one of
 * their products: a revocation row supersedes it (append-only), and the answer stops counting.
 */
const BODY = z.strictObject({
  product_id: z.number().int().positive().refine(Number.isSafeInteger),
  question_id: z.string().max(64),
});

export async function POST(request: Request) {
  const owner = await ownerSession({ action: "policy:answers", limit: 120 });
  if (!owner.ok) return owner.response;
  const parsed = await ownerBody(request, BODY);
  if (!parsed.ok) return parsed.response;
  return ownerResponse(await revokePolicyAnswer(owner.session, { productId: parsed.body.product_id, questionId: parsed.body.question_id }), 201);
}

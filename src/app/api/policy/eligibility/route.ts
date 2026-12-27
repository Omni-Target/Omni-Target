import { z } from "zod";
import { apiError, apiOk } from "@/lib/api/response";
import { checkMetaEligibility, eligibilityDeps } from "@/modules/meta-gate/eligibility";
import { ownerBody, ownerSession } from "../_shared/owner-route";

/**
 * POST /api/policy/eligibility (Phase 6.5, OA-5). Whether Meta's rules let one of the owner's products be advertised, what
 * that means and what to do next, with the questions to answer. A POST because it records the assessment, and first the
 * product's evidence when none is stored. No model, no brief, no credit. Owner only, and off with the rest of the family
 * unless POLICY_OWNER_API_ENABLED is "true".
 */
const BODY = z.strictObject({ product_id: z.number().int().positive().refine(Number.isSafeInteger) });

export async function POST(request: Request) {
  const owner = await ownerSession({ action: "policy:eligibility", limit: 120 });
  if (!owner.ok) return owner.response;
  const parsed = await ownerBody(request, BODY);
  if (!parsed.ok) return parsed.response;
  const result = await checkMetaEligibility(parsed.body.product_id, eligibilityDeps(owner.session));
  return result.ok ? apiOk(result.eligibility) : apiError("Product not found", 404, result.code);
}

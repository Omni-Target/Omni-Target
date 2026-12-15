import { z } from "zod";
import { revokePolicyAuthorisation } from "@/modules/policy/owner";
import { ownerBody, ownerResponse, ownerSession } from "../../_shared/owner-route";

/**
 * POST /api/policy/authorisations/revoke (Phase 6.5, task 6.5-5). Revoke one of the shop's standing authorisation
 * records: a revocation row supersedes it (append-only) and keeps its requirement, holder and scope.
 */
const BODY = z.strictObject({ id: z.string().max(36) });

export async function POST(request: Request) {
  const owner = await ownerSession({ action: "policy:authorisations", limit: 30 });
  if (!owner.ok) return owner.response;
  const parsed = await ownerBody(request, BODY);
  if (!parsed.ok) return parsed.response;
  return ownerResponse(await revokePolicyAuthorisation(owner.session, { id: parsed.body.id }), 201);
}

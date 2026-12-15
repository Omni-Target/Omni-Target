import { z } from "zod";
import { policyAuthorisations, recordPolicyAuthorisation } from "@/modules/policy/owner";
import { ownerBody, ownerResponse, ownerSession } from "../_shared/owner-route";

/**
 * The owner's typed authorisation records (Phase 6.5, task 6.5-5; decision P13).
 *
 * GET: every record of the shop (append-only chains), each with its state now.
 * POST: record an attestation ('attested') or a statement that an authorisation is not held ('missing') for a
 * requirement of the channel's active ruleset, optionally superseding a standing record of the same requirement.
 *
 * An attestation never satisfies an advertising requirement, and nothing here verifies it: 'verified' is refused, and
 * the holder reference is the merchant's own string.
 */
export async function GET() {
  const owner = await ownerSession({ action: "policy:authorisations:read", limit: 60 });
  if (!owner.ok) return owner.response;
  return ownerResponse(await policyAuthorisations(owner.session));
}

const BODY = z.strictObject({
  channel: z.string().max(32),
  record: z.record(z.string(), z.unknown()),
  supersedes: z.string().max(36).nullable().optional(),
});

export async function POST(request: Request) {
  const owner = await ownerSession({ action: "policy:authorisations", limit: 30 });
  if (!owner.ok) return owner.response;
  const parsed = await ownerBody(request, BODY);
  if (!parsed.ok) return parsed.response;
  const { channel, record, supersedes } = parsed.body;
  return ownerResponse(await recordPolicyAuthorisation(owner.session, { channel, record, supersedes: supersedes ?? null }), 201);
}

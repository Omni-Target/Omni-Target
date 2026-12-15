import { apiError } from "@/lib/api/response";
import { policyQuestions } from "@/modules/policy/owner";
import { ownerResponse, ownerSession } from "../_shared/owner-route";

/**
 * GET /api/policy/questions?product=<Shopify product ID>&channel=<channel> (Phase 6.5, task 6.5-5). The questions the
 * channel's active ruleset asks about one of the owner's products, each with its current answer and whether it counts,
 * and the package SHA-256 and fact fingerprints an answer must repeat. Owner only; it records nothing.
 */
const PARAMS = ["product", "channel"];

export async function GET(request: Request) {
  const owner = await ownerSession({ action: "policy:questions", limit: 120 });
  if (!owner.ok) return owner.response;
  const params = new URL(request.url).searchParams;
  const [product, channel] = PARAMS.map((name) => params.getAll(name));
  if ([...params.keys()].some((key) => !PARAMS.includes(key)) || product.length !== 1 || channel.length !== 1 || !/^\d{1,16}$/.test(product[0])) {
    return apiError("Invalid request: product and channel", 400, "invalid_request");
  }
  return ownerResponse(await policyQuestions(owner.session, { productId: Number(product[0]), channel: channel[0] }));
}

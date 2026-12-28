import { z } from "zod";
import { PLATFORMS } from "@/modules/meta-gate/channels";

/**
 * The brief request after Phase 6, task 4 (I1). The browser names the product by its Shopify ID and sends only its own
 * choices; the server reads every product and store fact from the mirror. Product details and store context from the
 * browser are refused, by name, and so is any other field: nothing the browser sends can become evidence.
 */
export const REMOVED_REQUEST_FIELDS = [
  "productName", "productDescription", "productPrice", "productVariants",
  "gatewayInsight", "isNewLaunch", "storeAov", "shopifyStoreCountry", "topCustomerLocations",
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (max: number) => z.string().max(max);

const productId = z.union([z.number(), z.string().regex(/^[1-9][0-9]{0,15}$/)])
  .transform((value) => Number(value))
  .refine((value) => Number.isSafeInteger(value) && value > 0, "must be a Shopify product ID");

export const GenerateBriefRequest = z.strictObject({
  requestId: z.string().regex(UUID).optional(),
  productId: productId.optional(),
  brandName: z.string().trim().min(1).max(255),
  /** The merchant's own description for this brief: context only, never evidence. */
  merchantDescription: text(20_000).nullable().optional(),
  targetAudience: text(500).optional(),
  campaignGoal: text(100).optional(),
  tonePreference: text(100).optional(),
  /** One of the governed channels, exactly as written; which of them a brief can be written for is the gate's (channels.ts). */
  platform: z.enum(PLATFORMS).optional(),
  imageUrl: text(2_048).nullable().optional(),
  mediaUrl: text(2_048).nullable().optional(),
  isRegeneration: z.boolean().optional(),
  /** The merchant was told that advertising the product is likely to lose money, and asked for the brief anyway. */
  expectedLossAccepted: z.boolean().optional(),
  campaignId: z.string().regex(UUID).nullable().optional(),
}).superRefine((request, ctx) => {
  if (request.isRegeneration) {
    if (!request.campaignId) ctx.addIssue({ code: "custom", path: ["campaignId"], message: "is required for a variation" });
  } else if (request.productId === undefined) {
    ctx.addIssue({ code: "custom", path: ["productId"], message: "is required" });
  }
});

export type GenerateBriefRequest = z.infer<typeof GenerateBriefRequest>;

export interface InvalidRequestBody {
  error: "invalid_request";
  message: string;
  /** The fields refused or invalid. */
  fields: string[];
  charged: false;
  requestId: string | null;
}

export function parseGenerateRequest(body: unknown): { ok: true; request: GenerateBriefRequest } | { ok: false; body: InvalidRequestBody } {
  const requestId = body && typeof body === "object" && typeof (body as { requestId?: unknown }).requestId === "string"
    && UUID.test((body as { requestId: string }).requestId) ? (body as { requestId: string }).requestId : null;
  const parsed = GenerateBriefRequest.safeParse(body);
  if (parsed.success) return { ok: true, request: parsed.data };
  const fields = [...new Set(parsed.error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys" ? issue.keys : [issue.path.join(".") || "body"]))].sort();
  const removed = fields.filter((field) => (REMOVED_REQUEST_FIELDS as readonly string[]).includes(field));
  return {
    ok: false,
    body: {
      error: "invalid_request",
      message: removed.length
        ? `The brief request no longer accepts ${removed.join(", ")}: send productId, and the product's details are read from your Shopify catalogue. No credit was charged.`
        : `The brief request is not valid (${fields.join(", ")}). No credit was charged.`,
      fields,
      charged: false,
      requestId,
    },
  };
}

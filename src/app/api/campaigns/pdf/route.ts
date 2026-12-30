import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { pdfFileName } from "@/lib/brief-pdf-types";
import { MAX_PDF_BODY_BYTES, parseBriefPdfParams } from "@/lib/brief-pdf-schema";
import { buildBriefHTML } from "@/lib/brief-html-template";
import { savedPolicy } from "@/lib/full-brief";
import { savedOfferValidUntil } from "@/lib/offer-validity";
import { copyOf, PHOTO_REVIEW_FIRST, photoReview, savedBrief } from "@/lib/photo-review";
import { uuidOrNull } from "@/lib/shopify-oauth";
import { getBriefVersion, getBriefVersions, getCampaign, tenantFor } from "@/modules/campaigns/repository";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Renders a campaign brief to HTML (in-app preview) or PDF (download).
 *
 * SEC-06: the payload comes from the browser, so it is size-capped and
 * schema-validated before rendering; the HTML carries a strict document CSP
 * (no script, no external requests), the preview iframe is sandboxed, and the
 * headless Chromium renderer blocks every non-data: request.
 *
 * The ad itself never comes from the browser (owner decision D24): the request names the saved brief, and its text and hooks are
 * read here. A brief with an open question about its photo is not rendered in any form, the preview included, which can be printed.
 */
export async function POST(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  const limited = await enforceRateLimit({
    action: "campaigns:pdf",
    identifier: userId,
    limit: 40,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  // JSON only: a cross-site HTML form cannot send application/json without a
  // CORS preflight, so this also closes the form-POST path to this endpoint.
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_PDF_BODY_BYTES) {
    return NextResponse.json({ error: "Brief payload too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const validated = parseBriefPdfParams(body);
  if (!validated.ok) {
    return NextResponse.json({ error: "Invalid brief payload", field: validated.error }, { status: 400 });
  }

  const brief = await exportedBrief(userId, body as { campaignId?: unknown; versionId?: unknown }).catch((error: unknown) => {
    console.error("[PDF API] The saved brief could not be read:", error instanceof Error ? error.message : String(error));
    return "unavailable" as const;
  });
  if (brief === "unavailable") return NextResponse.json({ error: "Your saved brief could not be read. Please try again." }, { status: 503 });
  if (!brief) return NextResponse.json({ error: "This brief was not found. Reload the page and try again." }, { status: 404 });
  if (photoReview(brief).open.length > 0) return NextResponse.json({ error: PHOTO_REVIEW_FIRST, code: "photo_review_needed" }, { status: 409 });
  const params = {
    ...validated.params,
    copy: { ...validated.params.copy, ...copyOf(brief.ad) },
    offerValidUntil: savedOfferValidUntil(brief.data),
    policy: savedPolicy(brief.data),
    adPicture: brief.picture,
    // Hooks the page does not show, such as an old brief's placeholders, are not added.
    creative_hooks: validated.params.creative_hooks?.length ? [...brief.ad.hooks] : [],
  };

  const searchParams = new URL(request.url).searchParams;
  // `format=pdf` → render a real, downloadable PDF via headless Chromium.
  // Anything else → the same document as HTML, for the preview in the app.
  const wantsPdf = searchParams.get("format") === "pdf";

  try {
    // The same HTML document powers the preview and the download, so they match.
    const html = await buildBriefHTML(params);

    if (wantsPdf) {
      // Render with the real browser engine so the file is a faithful, vector
      // reproduction of the preview (correct fonts, icons, spacing, colors).
      const { renderHtmlToPdf } = await import("@/lib/pdf/render-pdf");
      const pdf = await renderHtmlToPdf(html);
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${pdfFileName(params)}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (err: unknown) {
    console.error("[PDF API] Generation error:", err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "Failed to generate brief" }, { status: 500 });
  }
}

/** The saved brief the request names, only when it is the session user's. Without a version: the chosen one, or a brief older than versions. */
async function exportedBrief(userId: string, { campaignId, versionId }: { campaignId?: unknown; versionId?: unknown }) {
  const id = uuidOrNull(campaignId);
  const named = uuidOrNull(versionId);
  const tenant = id && (versionId == null || named) ? await tenantFor(userId) : null;
  const campaign = tenant && id ? await getCampaign(tenant, id) : null;
  if (!tenant || !id || !campaign) return null;
  if (named) {
    const version = await getBriefVersion(tenant, id, named);
    return version && { ...savedBrief(campaign, version), picture: campaign.media_url };
  }
  const versions = await getBriefVersions(tenant, id);
  const chosen = versions.find((version) => version.is_selected) ?? null;
  return versions.length && !chosen ? null : { ...savedBrief(campaign, chosen), picture: campaign.media_url };
}

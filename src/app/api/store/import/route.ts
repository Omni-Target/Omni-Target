import { after, NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { storeImportStatus } from "@/modules/insights/import-status";
import { dispatchShopInsights } from "@/modules/jobs/trigger";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const log = createLogger({ module: "store-import" });
const NO_STORE = { "Cache-Control": "private, no-store" };

/** The last request made for each shop by this server, so that a page asking every few seconds does not repeat it. */
const asked = new Map<string, string>();

/**
 * How the reading of the merchant's shop is going (Phase 7): one word per part, from the server's own records. When a part has come in
 * that the figures do not have yet, the worker is asked to work them out. A failure here says nothing about the import.
 */
export async function GET() {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  try {
    const { status, ask } = await storeImportStatus(auth.userId);
    if (ask && asked.get(ask.shopDomain) !== ask.reason) {
      asked.set(ask.shopDomain, ask.reason);
      after(async () => { if (!(await dispatchShopInsights(ask.shopDomain, ask.reason))) asked.delete(ask.shopDomain); });
    }
    return NextResponse.json(status, { headers: NO_STORE });
  } catch (error) {
    log.warn("Import status not read", {}, error);
    return NextResponse.json({ error: "We couldn’t check on your shop just now.", code: "status_unavailable" }, { status: 503, headers: NO_STORE });
  }
}

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { parseBrandVoice } from "@/modules/creative/brand-voice";
import { saveBrandVoice } from "@/modules/workspaces/brand-voice";
import { currentWorkspaceFor } from "@/modules/workspaces/current";

/**
 * Saves the brand voice of the merchant's current workspace (Phase 6, task 9). The workspace is never taken from the
 * browser, and the database checks its owner again. The settings page reads the saved values itself.
 */
export async function PUT(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const limited = await enforceRateLimit({ action: "workspaces:brand-voice", identifier: auth.userId, limit: 30, windowSeconds: 600 });
  if (!limited.ok) return limited.response;
  const parsed = parseBrandVoice(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const workspace = await currentWorkspaceFor(auth.userId);
    if (!workspace || workspace.status !== "active") return NextResponse.json({ error: "Connect your Shopify store first" }, { status: 409 });
    await saveBrandVoice(workspace.workspace_id, auth.userId, parsed.voice);
    return NextResponse.json(parsed.voice);
  } catch (error) {
    console.error("Brand voice save failed", error instanceof Error ? error.message : "");
    return NextResponse.json({ error: "Your brand voice could not be saved. Please retry." }, { status: 503 });
  }
}

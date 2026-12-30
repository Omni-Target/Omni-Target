import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { exportsForOwner } from "@/modules/compliance/exports-repository";
import { economicsInputs } from "@/modules/economics/repository";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { brandVoiceFor } from "@/modules/workspaces/brand-voice";
import { currentWorkspaceFor } from "@/modules/workspaces/current";

/**
 * What the settings pages read on the server, each part by itself. A failed read says so ("failed") and is never shown as an empty
 * setting, so nobody saves defaults over what they once entered.
 */
export type Read<T> = { is: "read"; value: T } | { is: "failed" } | { is: "no-shop" };

const who = cache(async () => {
  const { userId } = await auth();
  if (!userId) redirect("/login");
  const workspace = await currentWorkspaceFor(userId);
  return { userId, workspace, shop: workspace?.status === "active" ? workspace.shop_domain : null };
});
const attempt = async <T>(read: () => Promise<T>): Promise<Read<T>> => {
  try { return { is: "read", value: await read() }; } catch (error) {
    console.error("Settings read failed", error instanceof Error ? error.message : "");
    return { is: "failed" };
  }
};

export const readShop = async () => (await who()).shop;

/** The costs and limits that hold for the whole shop, with the currency they are in. */
export async function readInputs() {
  const { shop } = await who();
  if (!shop) return { is: "no-shop" } as const;
  return attempt(async () => {
    const shopKey = await shopKeyFor(shop);
    if (shopKey === null) return { currency: null, inputs: [] };
    const { currency, inputs } = await economicsInputs(shopKey, []);
    return { currency, inputs: inputs.filter((input) => input.product_id === 0).map(({ key, value, state, entered_at }) => ({ key: key as string, value, state, entered_at })) };
  });
}

export async function readVoice() {
  const { shop, workspace } = await who();
  return shop && workspace ? attempt(() => brandVoiceFor(workspace.workspace_id)) : ({ is: "no-shop" } as const);
}

export async function readRequests() {
  const { userId, workspace } = await who();
  return workspace ? attempt(() => exportsForOwner(userId, workspace.workspace_id)) : ({ is: "no-shop" } as const);
}

export async function readEmail(): Promise<string | null> {
  const { userId } = await who();
  const user = await (await clerkClient()).users.getUser(userId).catch(() => null);
  return user?.primaryEmailAddress?.emailAddress ?? null;
}

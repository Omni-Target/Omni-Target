import type { Metadata } from "next";
import { ShopPart } from "@/components/settings/shop";
import { readShop } from "../read";

export const metadata: Metadata = { title: "Your shop" };

export default async function ShopSettingsPage() {
  return <ShopPart domain={await readShop()} />;
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectShop } from "@/components/auth/connect-shop";

export const metadata: Metadata = { title: "Connect your shop" };

export default function ConnectShopifyPage() {
  return <Suspense fallback={null}><ConnectShop /></Suspense>;
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { ClerkLoaded, ClerkLoading } from "@clerk/nextjs";
import { BackFromShopify, Finishing } from "@/components/auth/back-from-shopify";

export const metadata: Metadata = { title: "Finishing the connection" };

export default function ShopifyCallbackPage() {
  return (
    <Suspense fallback={<Finishing />}>
      <ClerkLoading><Finishing /></ClerkLoading>
      <ClerkLoaded><BackFromShopify /></ClerkLoaded>
    </Suspense>
  );
}

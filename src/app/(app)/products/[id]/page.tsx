import type { Metadata } from "next";
import { Product } from "@/components/products/product";
import { featureEnabled } from "@/lib/api/feature-gate";

export const metadata: Metadata = { title: "Product" };

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Product key={id} id={decodeURIComponent(id)} meta={featureEnabled("policy_owner_api")} />;
}

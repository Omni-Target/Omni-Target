import type { Metadata } from "next";
import { Suspense } from "react";
import { Products, ProductsLoading } from "@/components/products/products";
import { PageContainer } from "@/components/layout/page-container";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage() {
  return <Suspense fallback={<PageContainer className="flex flex-col gap-6"><ProductsLoading /></PageContainer>}><Products /></Suspense>;
}

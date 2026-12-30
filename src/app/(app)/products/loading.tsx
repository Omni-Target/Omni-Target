import { PageContainer } from "@/components/layout/page-container";
import { ProductsLoading } from "@/components/products/products";

export default function Loading() {
  return <PageContainer className="flex flex-col gap-6"><ProductsLoading /></PageContainer>;
}

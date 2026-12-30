import { PageContainer } from "@/components/layout/page-container";
import { ProductLoading } from "@/components/products/product";

export default function Loading() {
  return <PageContainer className="flex flex-col gap-7"><ProductLoading /></PageContainer>;
}

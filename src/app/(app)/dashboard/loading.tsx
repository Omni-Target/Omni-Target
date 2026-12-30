import { PageContainer } from "@/components/layout/page-container";

/** Home draws its own waiting page; this only holds its place until it is there. */
export default function Loading() {
  return <PageContainer><p role="status" className="sr-only">Getting your numbers ready</p></PageContainer>;
}

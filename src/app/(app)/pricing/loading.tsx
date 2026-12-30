import { PageContainer } from "@/components/layout/page-container";
import { Bone } from "@/components/ui/page-parts";

export default function CreditsLoading() {
  return (
    <PageContainer className="flex flex-col gap-8"><span role="status" className="sr-only">Loading your credits</span>
      <Bone className="h-12 w-52" /><Bone className="h-36 w-full rounded-3xl" />
      <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <Bone key={i} className="h-56 w-full rounded-2xl" />)}</div>
    </PageContainer>
  );
}

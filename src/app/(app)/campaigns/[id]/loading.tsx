import { PageContainer } from "@/components/layout/page-container";
import { Bone } from "@/components/ui/page-parts";

export default function BriefLoading() {
  return (
    <PageContainer className="flex flex-col gap-6">
      <p role="status" className="sr-only">Opening your brief</p>
      <Bone className="h-5 w-32" />
      <div className="grid items-start gap-8 @4xl/page:grid-cols-[minmax(22rem,5fr)_minmax(0,6fr)] @4xl/page:gap-10 @wide/page:gap-16">
        <Bone className="h-[34rem] rounded-3xl max-@4xl/page:order-2" />
        <div className="flex flex-col gap-6"><div className="flex flex-col gap-3"><Bone className="h-4 w-40" /><Bone className="h-10 w-3/4" /></div><div className="flex gap-2"><Bone className="h-14 w-44 rounded-full" /><Bone className="h-14 w-44 rounded-full" /></div>{[0, 1, 2, 3, 4].map((row) => <Bone key={row} className="h-10 w-full" />)}</div>
      </div>
    </PageContainer>
  );
}

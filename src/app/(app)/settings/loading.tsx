import { Bone } from "@/components/ui/page-parts";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-6">
      <Bone className="h-9 w-64 max-w-full" /><Bone className="h-32 w-full rounded-3xl" />
      <div className="grid gap-5 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Bone key={i} className="h-12 w-full" />)}</div>
    </div>
  );
}

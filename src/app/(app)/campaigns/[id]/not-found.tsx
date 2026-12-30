import Link from "next/link";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Stopped } from "@/components/ui/page-parts";

export default function BriefNotFound() {
  return <PageContainer><Stopped icon="files" title="We can’t open this brief" text="It may belong to another shop, or the link may be incomplete."><Button asChild><Link href="/briefs">See all saved briefs</Link></Button></Stopped></PageContainer>;
}

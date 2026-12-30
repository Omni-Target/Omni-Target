import type { Metadata } from "next";
import { Studio } from "@/components/studio/studio";

export const metadata: Metadata = { title: "Brief Studio" };

export default function StudioPage() {
  return <Studio />;
}

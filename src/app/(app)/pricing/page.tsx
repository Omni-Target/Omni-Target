import type { Metadata } from "next";
import { Suspense } from "react";
import { Credits } from "@/components/pricing/credits";
import CreditsLoading from "./loading";

export const metadata: Metadata = { title: "Credits" };

export default function CreditsPage() {
  return <Suspense fallback={<CreditsLoading />}><Credits /></Suspense>;
}

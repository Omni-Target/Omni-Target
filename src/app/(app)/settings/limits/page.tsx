import type { Metadata } from "next";
import { LimitsPart } from "@/components/settings/limits";
import { NotRead } from "@/components/settings/parts";
import { readInputs } from "../read";

export const metadata: Metadata = { title: "Advertising limits" };

export default async function LimitSettingsPage() {
  const inputs = await readInputs();
  return inputs.is === "read" ? <LimitsPart initial={inputs.value} /> : <NotRead title="Advertising limits" what="limits" why={inputs.is} />;
}

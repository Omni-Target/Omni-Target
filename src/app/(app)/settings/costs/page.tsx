import type { Metadata } from "next";
import { CostsPart } from "@/components/settings/costs";
import { NotRead } from "@/components/settings/parts";
import { readInputs } from "../read";

export const metadata: Metadata = { title: "Costs" };

export default async function CostSettingsPage() {
  const inputs = await readInputs();
  return inputs.is === "read" ? <CostsPart initial={inputs.value} /> : <NotRead title="What an order costs you" what="costs" why={inputs.is} />;
}

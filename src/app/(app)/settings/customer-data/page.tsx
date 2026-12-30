import type { Metadata } from "next";
import { CustomerDataPart } from "@/components/settings/customer-data";
import { NotRead } from "@/components/settings/parts";
import { readRequests } from "../read";

export const metadata: Metadata = { title: "Customer data requests" };

export default async function CustomerDataPage() {
  const requests = await readRequests();
  return requests.is === "failed" ? <NotRead title="Customer data requests" what="requests" why="failed" /> : <CustomerDataPart requests={requests.is === "read" ? requests.value : []} />;
}

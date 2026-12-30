import type { Metadata } from "next";
import { AccountPart } from "@/components/settings/account";
import { readEmail } from "../read";

export const metadata: Metadata = { title: "Account" };

export default async function AccountSettingsPage() {
  return <AccountPart email={await readEmail()} />;
}

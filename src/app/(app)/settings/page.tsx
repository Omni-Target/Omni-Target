import type { Metadata } from "next";
import { SettingsList } from "@/components/settings/list";
import { ShopPart } from "@/components/settings/shop";
import { readEmail, readInputs, readRequests, readShop, readVoice } from "./read";

export const metadata: Metadata = { title: "Settings" };

/** On a phone this is the list of parts; where there is room for the list beside a part, it opens on the shop. */
export default async function SettingsPage() {
  const [shop, inputs, voice, requests, email] = await Promise.all([readShop(), readInputs(), readVoice(), readRequests(), readEmail()]);
  return (
    <>
      <div className="md:hidden"><SettingsList shop={shop !== null} inputs={inputs} voice={voice} requests={requests} email={email} /></div>
      <div className="max-md:hidden"><ShopPart domain={shop} /></div>
    </>
  );
}

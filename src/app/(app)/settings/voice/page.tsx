import type { Metadata } from "next";
import { NotRead } from "@/components/settings/parts";
import { VoicePart } from "@/components/settings/voice";
import { readVoice } from "../read";

export const metadata: Metadata = { title: "Brand voice" };

export default async function VoiceSettingsPage() {
  const voice = await readVoice();
  return voice.is === "read" ? <VoicePart initial={voice.value} /> : <NotRead title="Brand voice" what="brand voice" why={voice.is} />;
}

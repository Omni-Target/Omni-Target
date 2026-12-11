import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";

/**
 * The channel policy registry (`rulesets/channels.json`; Phase 6.5, task 2). It decides, per channel, whether a policy
 * decision is required (Meta), deliberately not assessed in V1 (`unsupported_v1`), or not applicable because the channel
 * is not advertising. Anything it does not list is unknown and refused (decision step 1). Its canonical SHA-256 is an
 * input to every assessment.
 */

const meaning = z.string().min(1);
const channelId = z.string().min(1);
const entrySchema = z.discriminatedUnion("mode", [
  z.object({ channel: channelId, mode: z.literal("required"), ruleset: z.string().min(1), meaning }),
  z.object({ channel: channelId, mode: z.literal("unsupported_v1"), meaning }),
  z.object({ channel: channelId, mode: z.literal("not_advertising"), meaning }),
]);

const registrySchema = z.object({
  schema_version: z.literal(1),
  status: z.string().min(1),
  channels: z.array(entrySchema).min(1),
  unknown: z.object({ mode: z.literal("refused"), code: z.literal("policy_channel_unknown") }),
});

export type ChannelEntry = z.infer<typeof entrySchema>;

export interface PreparedRegistry {
  readonly sha256: string;
  readonly status: string;
  lookup(channel: string): ChannelEntry | undefined;
}

export type RegistryLoad = { ok: true; registry: PreparedRegistry } | { ok: false; problems: string[] };

export function prepareRegistry(raw: unknown): RegistryLoad {
  const parsed = registrySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `registry: ${issue.path.join(".")}: ${issue.message}`) };
  const entries = new Map<string, ChannelEntry>();
  const problems: string[] = [];
  for (const entry of parsed.data.channels) {
    if (entries.has(entry.channel)) problems.push(`registry: duplicate channel ${entry.channel}`);
    entries.set(entry.channel, Object.freeze({ ...entry }));
  }
  if (problems.length > 0) return { ok: false, problems };
  const registry: PreparedRegistry = {
    sha256: sha256Hex(canonicalJson(raw)),
    status: parsed.data.status,
    lookup: (channel) => entries.get(channel),
  };
  return { ok: true, registry: Object.freeze(registry) };
}

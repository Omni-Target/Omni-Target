import { META_API_VERSION, META_GRAPH_BASE } from "@/lib/meta-api";
import { timed } from "@/platform/spans";
import { INTEREST_RULES, type MetaAnswer, type MetaInterest, type MetaRequest } from "./interests";

/**
 * Meta's interest search, read only (Phase 5, task 7): `search?type=adinterest` and `search?type=adinterestsuggestion`
 * on Marketing API v25.0 (src/lib/meta-api.ts). Nothing is published, created or spent.
 *  - The token travels in the Authorization header, never in the URL, so it cannot reach a log or an error report.
 *  - Every answer is kept as received (bounded), with the API version and when Meta answered, so a recomputation reads it
 *    instead of asking Meta again.
 *  - It never throws: a failed request is an answer with ok false and Meta's error code.
 */
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const text = (v: unknown, n = 200): string | null => (typeof v === "string" && v.trim() ? clip(v.trim(), n) : null);

/** One interest from Meta's JSON, bounded; null when it has no usable ID or name. */
export function normaliseMetaInterest(raw: unknown): MetaInterest | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" || typeof r.id === "number" ? String(r.id) : "";
  const name = text(r.name);
  if (!/^[0-9]{1,24}$/.test(id) || !name) return null;
  return {
    id, name,
    path: Array.isArray(r.path) ? r.path.slice(0, 8).flatMap((p) => (text(p) ? [text(p)!] : [])) : [],
    topic: text(r.topic), disambiguation_category: text(r.disambiguation_category),
    audience_size_lower_bound: count(r.audience_size_lower_bound), audience_size_upper_bound: count(r.audience_size_upper_bound),
    audience_size: count(r.audience_size),
  };
}

export function metaInterestUrl(request: MetaRequest): string {
  const url = new URL(`${META_GRAPH_BASE}/search`);
  if (request.kind === "search") {
    url.searchParams.set("type", "adinterest");
    url.searchParams.set("q", request.q);
    url.searchParams.set("limit", String(INTEREST_RULES.searchLimit));
  } else {
    url.searchParams.set("type", "adinterestsuggestion");
    url.searchParams.set("interest_list", JSON.stringify(request.interest_list));
    url.searchParams.set("limit", String(INTEREST_RULES.suggestionLimit));
  }
  return url.toString();
}

/** Asks Meta one interest question with the given token. */
export function metaInterestAsker(token: string, options: { fetchImpl?: typeof fetch; now?: () => Date; timeoutMs?: number } = {}) {
  const fetchFn = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  return async (request: MetaRequest): Promise<MetaAnswer> => {
    const base = { request, api_version: META_API_VERSION };
    try {
      const { response, answeredAt, body } = await timed("meta", request.kind, async () => {
        const response = await fetchFn(metaInterestUrl(request), {
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(options.timeoutMs ?? 8_000),
        });
        const answeredAt = now().toISOString();
        return { response, answeredAt, body: (await response.json().catch(() => null)) as { data?: unknown; error?: Record<string, unknown> } | null };
      });
      const error = body?.error;
      if (!response.ok || error) {
        return { ...base, answered_at: answeredAt, ok: false, http_status: response.status, data: [],
          error: { code: typeof error?.code === "number" ? error.code : null, type: text(error?.type, 60),
            message: text(error?.message, 200) ?? `HTTP ${response.status}` } };
      }
      const data = Array.isArray(body?.data) ? body.data.slice(0, 25).flatMap((item) => normaliseMetaInterest(item) ?? []) : [];
      return { ...base, answered_at: answeredAt, ok: true, http_status: response.status, error: null, data };
    } catch (err) {
      return { ...base, answered_at: now().toISOString(), ok: false, http_status: null, data: [],
        error: { code: null, type: "network", message: clip(err instanceof Error ? err.message : String(err), 200) } };
    }
  };
}

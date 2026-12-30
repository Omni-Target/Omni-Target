/** The merchant's saved briefs, as the list, Home and the studio ask for them. */
export interface BriefListItem {
  id: string;
  brand_name: string | null;
  product_name: string | null;
  product_description: string | null;
  product_price: string | null;
  media_url: string | null;
  headline: string | null;
  cta: string | null;
  status: string | null;
  created_at: string | null;
  variation_count: number;
}

// Shared with the campaigns page, which invalidates it after a brief is
// finalized so the history reflects the new brief without a refresh.
export const BRIEFS_QUERY_KEY = ["campaigns", "list"] as const;

export async function fetchBriefHistory(): Promise<BriefListItem[]> {
  const res = await fetch("/api/campaigns");
  if (!res.ok) throw new Error("Failed to load briefs");
  const data = await res.json();
  return (data.campaigns as BriefListItem[]) ?? [];
}

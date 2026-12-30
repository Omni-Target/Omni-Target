export interface CreditPack {
  id: "free" | "single" | "starter" | "growth" | "scale";
  name: string;
  description: string;
  credits: number;
  unlimited_days: number;
  price_usd: number;
  price_ngn: number;
  stripe_price_id?: string;
}

export const CREDIT_PACKS: CreditPack[] = [
  {
    id: "free",
    name: "Free Plan",
    description: "Get started with your first high-converting ad brief.",
    credits: 1,
    unlimited_days: 0,
    price_usd: 0,
    price_ngn: 0,
  },
  {
    id: "starter",
    name: "Starter Pack",
    description: "Test your top 3 products with custom video hooks.",
    credits: 3,
    unlimited_days: 0,
    price_usd: 9,
    price_ngn: 13500,
  },
  {
    id: "growth",
    name: "Growth Pack",
    description: "Perfect for new collection drops and weekly testing.",
    credits: 10,
    unlimited_days: 0,
    price_usd: 25,
    price_ngn: 37500,
  },
  {
    id: "scale",
    name: "Scale Pack",
    description: "Cover your entire store catalog with maximum savings.",
    credits: 30,
    unlimited_days: 0,
    price_usd: 59,
    price_ngn: 88500,
  },
  {
    id: "single",
    name: "Single Brief",
    description: "Full intelligence brief for one product.",
    credits: 1,
    unlimited_days: 0,
    price_usd: 19,
    price_ngn: 28500,
  },
];

export function getPackById(id: string): CreditPack | undefined {
  return CREDIT_PACKS.find(p => p.id === id);
}

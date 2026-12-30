import type { Block, BlockState, ShopReading } from "@/modules/ingestion/reading";
import { BLOCKS } from "@/modules/ingestion/reading";
import type { StoreImportStatus } from "@/modules/insights/import-status";

/**
 * What may be said about the reading of a shop (Claude Design, file 06). Pure: the server's own word for each part goes in, plain
 * sentences come out. Nothing here knows a percentage or a time, because the server does not.
 */
const NAME: Record<Block, string> = { products: "products", stock: "stock", orders: "orders", customers: "customers", shop: "shop settings" };
export const listOf = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const start = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (blocks: Block[]) => blocks.length > 1 || blocks[0] !== "stock";

export const partsIn = (reading: Pick<ShopReading, "blocks">) => BLOCKS.filter((block) => reading.blocks[block] === "done");
/** Parts that will not come by themselves any more. */
export const partsOut = (reading: Pick<ShopReading, "blocks">) => BLOCKS.filter((block) => ["unread", "needs_permission", "withheld"].includes(reading.blocks[block]));

/** "Products and stock are in." */
export function sayPartsIn(reading: Pick<ShopReading, "blocks">): string {
  const parts = partsIn(reading);
  return parts.length ? `${start(listOf(parts.map((block) => NAME[block])))} ${plural(parts) ? "are" : "is"} in.` : "Nothing is in yet.";
}

export interface Problem {
  block: Block;
  state: Extract<BlockState, "unread" | "needs_permission" | "withheld">;
  title: string;
  text: string;
  /** What Omnitarget cannot say until this part is in. */
  until: string | null;
}

const UNTIL: Record<Block, string> = {
  products: "Until then, there’s nothing to write an ad about.",
  stock: "Until then, we can’t tell you what’s sold out.",
  orders: "Until then, we can’t tell you what people buy first or who comes back.",
  customers: "Until then, we can’t tell you who comes back.",
  shop: "Until then, we don’t know your country, your currency and your policies.",
};
const THEM: Record<Block, string> = { products: "them", stock: "it", orders: "them", customers: "them", shop: "them" };

const UNREAD: Record<Block, string> = {
  products: "We couldn’t read your products", stock: "We couldn’t read your stock", orders: "We couldn’t read your orders",
  customers: "We couldn’t work out who came back", shop: "We couldn’t read your shop settings",
};

/** Why one part is not in. `going`: the other parts are still being read, so this one cannot be asked for yet. */
export function problemWith(block: Block, reading: Pick<ShopReading, "blocks">, going: boolean): Problem | null {
  const state = reading.blocks[block];
  if (state === "unread") {
    const waits = block === "customers" && reading.blocks.orders !== "done";
    return {
      block, state, title: waits ? "Customers wait for your orders" : UNREAD[block], until: UNTIL[block],
      text: waits ? "We work out who came back from your orders. Once those are in, this part can be read too."
        : going ? `Something went wrong when we asked Shopify for ${THEM[block]}. The other parts are still being read, and you can try this one again when they’re done.`
          : `Something went wrong when we asked Shopify for ${THEM[block]}. Your shop is still connected, and you can read just this part again.`,
    };
  }
  if (state === "needs_permission") {
    const waits = block === "customers" && reading.blocks.orders === "needs_permission";
    return {
      block, state, until: null, title: waits ? "Customers wait for your orders" : `Shopify hasn’t let us see your ${NAME[block]}`,
      text: waits ? "We work out who came back from your orders. Once Shopify lets us see those, this part can be read too."
        : `${{ products: "Without them there’s nothing to write an ad about.", stock: "Without it we can’t tell you what’s sold out.", orders: "Without them we can’t tell you what people buy first.", customers: "Without them we can’t tell you who comes back.", shop: "Without them we can’t tell if you’re ready for ads." }[block]} You can say yes in Shopify. We only read, so nothing in your shop will change.`,
    };
  }
  if (state === "withheld") {
    return {
      block, state, until: null, title: block === "customers" ? "Shopify doesn’t tell us who your customers are" : `Shopify keeps your ${NAME[block]} closed to us`,
      text: block === "customers" ? "So we can’t count who came back. There’s nothing you need to do, and everything else works without it."
        : "Shopify doesn’t let our app see this part, whatever you choose. There’s nothing you need to do.",
    };
  }
  return null;
}

/** The one problem to speak about first: something the merchant can solve, before something they cannot. */
export function firstProblem(reading: Pick<ShopReading, "blocks">, going: boolean): Problem | null {
  const problems = BLOCKS.map((block) => problemWith(block, reading, going)).filter((problem) => problem !== null);
  return problems.find((p) => p.state === "needs_permission") ?? problems.find((p) => p.state === "unread" && !(p.block === "customers" && reading.blocks.orders !== "done")) ?? problems[0] ?? null;
}

/** "2 minutes ago", from the server's own time. Null: there was no news at all, so nothing is said about it. */
export function sinceWords(iso: string | null | undefined, now: number): string | null {
  const then = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(then)) return null;
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

export interface Line {
  /** Told once: which reading, and how it ended. Null while it goes on, when the line may stay. */
  key: string | null;
  tone: "going" | "done" | "attention";
  title: string;
  text: string;
  action: string;
}

const DAY = 24 * 60 * 60_000;

/**
 * The thin line on the other pages. While the first reading, or the reading of a missing part, goes on: how far it is. When it ends:
 * one message, for that reading only, until the merchant has seen Home or closed it. An old import is never announced, nor a routine
 * repair of parts that were already in.
 */
export function lineAbout(status: StoreImportStatus | undefined, going: boolean, now: number, told: string | null, watched: string | null): Line | null {
  const reading = status?.connected ? status.reading : null;
  if (!reading || reading.phase === "none") return null;
  const out = partsOut(reading);
  if (going) {
    const missing = BLOCKS.some((block) => reading.blocks[block] !== "done" && !out.includes(block));
    if (!reading.first && !missing) return null; // everything is in; only the figures are being worked out again
    if (reading.phase === "quiet") return { key: null, tone: "attention", title: "We can’t see right now if the reading is still going.", text: sayPartsIn(reading), action: "See how it’s going" };
    return { key: null, tone: "going", title: "We’re still reading your shop.", text: sayPartsIn(reading), action: "See how it’s going" };
  }
  const key = `${reading.importId}:${out.join("+") || "all"}`;
  const recent = reading.endedAt !== null && now - Date.parse(reading.endedAt) < DAY;
  if (key === told || !(watched === reading.importId || (recent && (reading.opening || out.length)))) return null;
  if (!out.length) return { key, tone: "done", title: "We’ve read your shop.", text: "Your numbers are ready.", action: "Go to Home" };
  const problem = firstProblem(reading, false)!;
  return { key, tone: "attention", title: out.length === 1 ? "One part of your shop isn’t in." : `${{ 2: "Two", 3: "Three", 4: "Four", 5: "Five" }[out.length]} parts of your shop aren’t in.`, text: `${problem.title}.`, action: "See what you can do" };
}

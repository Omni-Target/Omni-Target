import type { Job } from "./engine";

export interface EngineJob extends Job {
  /** What is said while this block is the one spoken about: what we do, and why it matters to the merchant. */
  lines: readonly [string, string];
  /** What the job really is, for whoever presses the block. */
  what: string;
}

/** The five parts of the first reading, in the order of BLOCKS (modules/ingestion/reading.ts). */
export const FIRST_JOBS: readonly EngineJob[] = [
  { name: "Products", icon: "tag", lines: ["We’re reading your products.", "Your ads get their facts from here."], what: "Names, prices, photos and descriptions, just as you have them in Shopify. When we write an ad, these are the facts we work from." },
  { name: "Stock", icon: "package", lines: ["We’re checking what’s in stock.", "Nobody likes an ad for something sold out."], what: "We look at how many you have of each product. If one is sold out, we’ll tell you before you advertise it." },
  { name: "Orders", icon: "files", lines: ["We’re going through your orders.", "They tell us what people really buy."], what: "We go back up to two years, if Shopify lets us see that far. Each order shows what was bought, when, and for how much." },
  { name: "Customers", icon: "repeat", lines: ["We’re finding who came back.", "And what they bought the first time."], what: "We look at each customer’s first order and what came after it. We only get a number for each customer, never a name, an email or a street address." },
  { name: "Your shop", icon: "store", lines: ["We’re looking at how your shop is set up.", "That’s how we’ll know if you’re ready for ads."], what: "Your country, your currency, and policies like returns and shipping. If something is missing, we’ll tell you before you spend money on ads." },
];

/** What is worked out for Home each time, from the copy of the shop that is already here. */
export const HOME_JOBS: readonly EngineJob[] = [
  { name: "Orders", icon: "files", lines: ["We’re going through your orders.", "They tell us what people really buy."], what: "We go through every order we can read, up to two years back. We already have a copy, so this doesn’t slow your shop down." },
  { name: "First buys", icon: "arch", lines: ["We’re finding what people buy first.", "That’s how we spot a gateway product."], what: "We look at each customer’s very first order and note what was in it. A product that keeps turning up there is good at bringing new people in." },
  { name: "Came back", icon: "repeat", lines: ["We’re counting who came back.", "Some people buy once, others stay."], what: "We check who ordered a second time, and which product they started with." },
  { name: "Costs", icon: "coins", lines: ["We’re taking your costs off each sale.", "What’s left can help pay for ads."], what: "We take the product cost you have in Shopify off the price. If one is missing, we’ll tell you instead of guessing." },
  { name: "Line-up", icon: "bars", lines: ["We’re lining up your products.", "The ones that bring new people in go first."], what: "We sort your products by how many people bought them first. That’s the order you’ll see on Home." },
];

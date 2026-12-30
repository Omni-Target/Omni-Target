/**
 * One short tour for each page (Claude Design, files 01 to 07). The first visit offers it, "Show me around" plays it again, and nothing
 * is locked while it runs. `at` names the part of the page a card stands beside, by its data-tour.
 */
export interface TourStop { title: string; text: string; at: string }
export interface Tour { ask: string; lead: string; stops: TourStop[] }

export const TOURS = {
  home: { ask: "First time here?", lead: "We’ll show you what sells first, what to do next and what to fix.", stops: [
    { title: "What people buy first", text: "The taller the block, the more people bought that product first. The orange one is where most new people start.", at: "shelf" },
    { title: "One next step", text: "We pick this from your orders. We only use a credit once your brief is saved.", at: "best" },
    { title: "What to fix", text: "These are things in your shop that could waste ad money. Tap one and we’ll take you to where you can fix it.", at: "look" },
  ] },
  products: { ask: "First time here?", lead: "We’ll show you how to find a product and read its line.", stops: [
    { title: "Find a product", text: "Search by name, or just look at what’s in stock, sold out or missing a cost.", at: "find" },
    { title: "Who it brings in", text: "Here you’ll see how many people bought it first, and whether it brings in new people, brings them back, or both.", at: "brings" },
    { title: "What it leaves, what to fix", text: "This is what’s left of the price after the product’s own cost. Beside it, you’ll see if anything is missing in Shopify.", at: "leaves" },
  ] },
  product: { ask: "New to product pages?", lead: "We answer four questions about each product. Here’s how to read them.", stops: [
    { title: "Every dot is a buyer", text: "The coloured dots are people who bought this product first. The darkest ones came back for more.", at: "q1" },
    { title: "What a sale leaves", text: "The coloured part is what you’d keep from a sale. If an ad costs more than that per sale, you lose money on the first order.", at: "q2" },
    { title: "Is your shop ready?", text: "We run nine checks. If something needs a look, we’ll tell you what it is and what to do.", at: "q3" },
    { title: "What Meta’s rules say", text: "It’s worth checking before you write. It takes a few seconds and doesn’t use a credit.", at: "q4" },
  ] },
  meta: { ask: "First time here?", lead: "You can check one product here, or your whole shop.", stops: [
    { title: "One product", text: "Pick a product and we’ll compare it with the Meta rules we know.", at: "one" },
    { title: "Your whole shop", text: "We’ll take the products that bring in new people and check them five at a time.", at: "shop" },
    { title: "Read the barrier", text: "If the barrier is up, we found no rule against the product. If it’s down, Meta doesn’t allow it. This is our check, not Meta’s approval.", at: "outcomes" },
  ] },
} as const satisfies Record<string, Tour>;

export type TourName = keyof typeof TOURS;

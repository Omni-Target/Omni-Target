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
  studio: { ask: "First time in the studio?", lead: "You choose a product, check the facts, and watch us write the ad.", stops: [
    { title: "Your request, in one sentence", text: "Tap any underlined part to change it. The dashed parts are our suggestions.", at: "sentence" },
    { title: "Pick the product", text: "Start with the product you want to sell. You can switch to another one whenever you like.", at: "stage" },
    { title: "What we know about it", text: "This is what your shop tells us about the product. Have a look before you spend a credit.", at: "facts" },
  ] },
  review: { ask: "Your ad is ready", lead: "We’ll show you what you can change, who it’s for and where the full brief is.", stops: [
    { title: "The ad", text: "This is what people will see. You can pick another button, and if a line needs your answer we’ll mark it.", at: "ad" },
    { title: "Who sees it", text: "This is the age range, place and interests we’d start with in Meta.", at: "who" },
    { title: "The full brief", text: "You’ll find everything on one page here, from openings to film and your test budget to the steps in Meta and the PDF.", at: "full" },
  ] },
  saved: { ask: "First time on Saved briefs?", lead: "This is where all your ads live.", stops: [
    { title: "Find a brief", text: "Search by product or headline, or just look at your drafts.", at: "find" },
    { title: "Open one", text: "You can read it, copy it or change it. Opening a brief never uses a credit.", at: "briefs" },
  ] },
  brief: { ask: "New to saved briefs?", lead: "We’ll show you what’s here and where the rest is.", stops: [
    { title: "The ad", text: "This is what people will see. You can copy the text, or change the ad in the studio.", at: "ad" },
    { title: "The short version", text: "Here’s who it’s for, what your test may cost and which version you’re looking at.", at: "facts" },
    { title: "The full brief", text: "You’ll find everything here, from the openings to the steps in Meta and the PDF.", at: "full" },
  ] },
  full: { ask: "New to the full brief?", lead: "You can read it here, copy a part or take the PDF with you.", stops: [
    { title: "Jump to a part", text: "There are eight parts, from the ad itself to what to do after the test.", at: "parts" },
    { title: "Copy one part", text: "Each of these buttons copies just the text beside it.", at: "copy" },
    { title: "Take it with you", text: "The PDF has the same content as this page.", at: "take" },
  ] },
  settings: { ask: "First time in Settings?", lead: "The more you tell us here, the better our advice about money gets.", stops: [
    { title: "See what your numbers do", text: "This example changes with the costs you enter below.", at: "example" },
    { title: "Fill in what you know", text: "You can leave the rest empty. We’ll say “not known” instead of guessing.", at: "fees" },
  ] },
  credits: { ask: "New to credits?", lead: "We’ll show you what you have and what uses it.", stops: [
    { title: "One square, one brief", text: "Each square is a brief you can still write. We only use a credit once a brief is saved.", at: "balance" },
    { title: "What is free", text: "You get three more versions of each brief for free, and Meta checks, reading, copying and the PDF don’t cost anything either.", at: "uses" },
  ] },
} as const satisfies Record<string, Tour>;

export type TourName = keyof typeof TOURS;

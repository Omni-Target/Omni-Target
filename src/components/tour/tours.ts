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
} as const satisfies Record<string, Tour>;

export type TourName = keyof typeof TOURS;

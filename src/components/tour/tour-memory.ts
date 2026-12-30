/**
 * What this browser remembers about the tours: which were offered, and how often the merchant said "Not now". An offer comes once for a
 * page, and after two refusals no more. "Show me around" always works. Kept for each signed-in person; nothing about the shop.
 */
export interface TourMemory { offered: string[]; refused: number }
const NOTHING: TourMemory = { offered: [], refused: 0 };
const keyOf = (userId: string) => `ot-tours:${userId}`;

export function readTourMemory(userId: string | null): TourMemory {
  if (!userId) return NOTHING;
  try {
    const stored = JSON.parse(localStorage.getItem(keyOf(userId)) ?? "null") as Partial<TourMemory> | null;
    return { offered: Array.isArray(stored?.offered) ? stored.offered.filter((name) => typeof name === "string") : [], refused: Number(stored?.refused) || 0 };
  } catch {
    return NOTHING;
  }
}

export const mayOffer = (memory: TourMemory, name: string) => memory.refused < 2 && !memory.offered.includes(name);

export function rememberTour(userId: string | null, name: string, refused: boolean): void {
  if (!userId) return;
  const memory = readTourMemory(userId);
  try {
    localStorage.setItem(keyOf(userId), JSON.stringify({ offered: [...new Set([...memory.offered, name])], refused: memory.refused + (refused ? 1 : 0) }));
  } catch { /* private browsing: the offer may come again */ }
}

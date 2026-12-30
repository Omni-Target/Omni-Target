/**
 * What this browser remembers of a shop's reading, for each signed-in person: the reading it saw under way (`watched`), the end it was
 * told of (`told`), and the welcome on Home that was closed (`met`). Only the import's own ID; nothing about the shop.
 */
type Remembered = "watched" | "told" | "met";
const keyOf = (userId: string, what: Remembered) => `ot-reading-${what}:${userId}`;

export function recall(userId: string, what: Remembered): string | null {
  try { return localStorage.getItem(keyOf(userId, what)); } catch { return null; }
}
export function remember(userId: string, what: Remembered, value: string): void {
  try { localStorage.setItem(keyOf(userId, what), value); } catch { /* private browsing: it may be told again */ }
}

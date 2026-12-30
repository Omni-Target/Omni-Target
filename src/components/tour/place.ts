/** Where a card stands: beside the thing it speaks about, never on it. All numbers are pixels in the window. */
export interface Box { x: number; y: number; w: number; h: number }
export interface Spot { left: number; top: number; notch: { side: "left" | "right" | "top" | "bottom"; at: number } | null }

const clamp = (value: number, from: number, to: number) => Math.max(from, Math.min(to, value));

export function placeCard(target: Box, window: { w: number; h: number }, card: { w: number; h: number }, left = 0): Spot {
  const gap = 26;
  const beside = clamp(target.y + Math.min(40, target.h / 2 - card.h / 2), 16, Math.max(16, window.h - card.h - 16));
  const notchDown = clamp(target.y + target.h / 2 - beside - 7, 28, card.h - 40);
  if (target.x + target.w + gap + card.w <= window.w - 16) return { left: target.x + target.w + gap, top: beside, notch: { side: "left", at: notchDown } };
  if (target.x - gap - card.w >= left + 8) return { left: target.x - gap - card.w, top: beside, notch: { side: "right", at: notchDown } };
  const x = clamp(target.x + target.w / 2 - card.w / 2, left + 16, Math.max(left + 16, window.w - card.w - 24));
  const notchAcross = clamp(target.x + target.w / 2 - x - 7, 24, card.w - 38);
  if (target.y + target.h + gap + card.h <= window.h - 12) return { left: x, top: target.y + target.h + gap, notch: { side: "top", at: notchAcross } };
  if (target.y - gap - card.h >= 12) return { left: x, top: target.y - gap - card.h, notch: { side: "bottom", at: notchAcross } };
  // No room beside, below or above: the card stands low in the window, over the part's own lower edge.
  return { left: x, top: window.h - card.h - 16, notch: null };
}

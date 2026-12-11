import type { Attack } from "./engine";

// Short-lived text effects (damage numbers, callouts) spawned by game events, expiring at frame `until`.
export type Fx =
  | { id: number; kind: "dmg"; x: number; amount: number; until: number }
  | { id: number; kind: "callout"; side: number; text: string; color: string; until: number };

// Where a hit lands on the defender (sprite units above the floor).
export const HIT_HEIGHT: Record<Attack, number> = { punch: 136, kick: 122, special: 120 };

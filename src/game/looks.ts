import { FIGHTERS, PLAYER, type FighterId } from "../../convex/game/fighters";
import type { CostumeId } from "../../convex/game/progress";

// Colours and proportions of every fighter, shared by the SVG portraits and
// the 3D arena renderer.

export type Combatant = FighterId | "player";

export type Look = {
  skin: string;
  top: string;
  upperArm: string;
  forearm: string;
  hand: string;
  thigh: string;
  shin: string;
  foot: string;
  scale: number;
  sleeveW?: number;
};

export const CLAN = "#d97757"; // Claude clan terracotta
export const GOLD = "#e0b23a";
export const INK = "#140b0b";

export const LOOKS: Record<Combatant, Look> = {
  player: {
    skin: "#e8b48a", top: "#d81e2a", upperArm: "#e8b48a", forearm: "#e8b48a",
    hand: "#c4141f", thigh: "#1b1b1f", shin: "#1b1b1f", foot: "#e8b48a", scale: 1,
  },
  haiku: {
    skin: "#f1c9a5", top: "#2ec5e8", upperArm: "#2ec5e8", forearm: "#1785a6",
    hand: "#1c2430", thigh: "#efe6d8", shin: "#1785a6", foot: "#1c2430", scale: 0.96,
  },
  sonnet: {
    skin: "#eec39c", top: "#c8643c", upperArm: "#f4efe6", forearm: "#f4efe6",
    hand: "#6b3a1e", thigh: "#2f2f38", shin: "#6b3a1e", foot: "#4a2712", scale: 1,
    sleeveW: 16,
  },
  opus: {
    skin: "#d9a77f", top: "#3b2266", upperArm: "#3b2266", forearm: "#4b2a7a",
    hand: GOLD, thigh: "#24163d", shin: GOLD, foot: "#8a6d12", scale: 1.12,
    sleeveW: 15,
  },
  jev: {
    skin: "#2b303b", top: "#2f3542", upperArm: "#3a4150", forearm: "#3a4150",
    hand: "#23262e", thigh: "#343a47", shin: "#3a4150", foot: "#15171c", scale: 1,
  },
};

// The challenger's unlockable costumes (top / pants / wraps+headband / flames).
export const COSTUME_LOOK: Record<CostumeId, Partial<Look> & { band: string; flame: [string, string] }> = {
  crimson: { top: "#d81e2a", thigh: "#1b1b1f", shin: "#1b1b1f", hand: "#c4141f", band: "#d81e2a", flame: ["#ff8a00", "#ffd23f"] },
  midnight: { top: "#1e3a8a", thigh: "#0f172a", shin: "#0f172a", hand: "#3b82f6", band: "#60a5fa", flame: ["#38bdf8", "#e0f2fe"] },
  jade: { top: "#15803d", thigh: "#052e16", shin: "#052e16", hand: "#22c55e", band: "#4ade80", flame: ["#a3e635", "#ecfccb"] },
  gold: { top: "#c99a06", thigh: "#2a210a", shin: "#2a210a", hand: "#fde047", band: "#fde047", flame: ["#f97316", "#fef08a"] },
  void: { top: "#4c1d95", thigh: "#0b0618", shin: "#0b0618", hand: "#c084fc", band: "#a855f7", flame: ["#e879f9", "#f5d0fe"] },
};

// The challenger wears their costume; everyone else has a fixed look.
export function lookOf(who: Combatant, costume: CostumeId = "crimson") {
  const outfit = who === "player" ? (COSTUME_LOOK[costume] ?? COSTUME_LOOK.crimson) : null;
  const look: Look = outfit ? { ...LOOKS.player, ...outfit } : LOOKS[who];
  return { look, outfit };
}

// Signature colour (UI accents, effects).
export const colorOf = (c: Combatant) => (c === "player" ? PLAYER.color : FIGHTERS[c].color);

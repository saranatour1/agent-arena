import type { GameEvent } from "../rt/engine";

// Hitstop (threejs-gameplay-systems, references/game-feel.md): heavy contact
// slows the simulation for a few frames of real time while the camera and
// effects keep running, so the blow reads as weight. Both PvP clients see the
// same events on the same engine frames, so lockstep is unaffected: only how
// fast frames are stepped changes, never what they compute.

export const HITSTOP_SCALE = 0.06;

export function hitstopMs(events: GameEvent[]): number {
  let ms = 0;
  for (const e of events) {
    if (e.type === "hit") ms = Math.max(ms, e.attack === "special" ? 120 : e.attack === "kick" ? 80 : 55);
    else if (e.type === "block") ms = Math.max(ms, 35);
    else if (e.type === "ko") ms = Math.max(ms, 140);
  }
  return ms;
}

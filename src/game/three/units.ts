import { WORLD_W } from "../rt/engine";

// One scene unit is 100 engine units, so the 0–1000 arena spans x = -5…5.
export const UNIT = 1 / 100;
export const ARENA_HALF = (WORLD_W / 2) * UNIT;
// Sprite (pose) units to scene units: the 2D arena showed 615 sprite px across
// its 1000 engine units, so fighters keep the same size relative to the stage.
export const POSE = (WORLD_W / 615) * UNIT;
// Pose skeletons stand on y = 205 with their body centre at x = 95.
export const POSE_GROUND = 205;
export const POSE_CENTER = 95;

export const sceneX = (worldX: number) => (worldX - WORLD_W / 2) * UNIT;

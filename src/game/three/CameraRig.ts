import * as THREE from "three";
import { ARENA_HALF } from "./units";

// Fighting-game camera: frames both fighters, keeps the floor line fixed near
// the bottom of the canvas, and layers trauma shake and an FOV punch on top
// (threejs-gameplay-systems, references/game-feel.md).

const FOV = 30;
const GROUND_MARGIN = 0.055; // floor sits this fraction of the height above the bottom edge
const WIDE = ARENA_HALF + 0.35; // half-width shown when fighters are far apart
const TIGHT = 4.7; // closest framing
const FRAME_PAD = 3; // scene units kept beyond each fighter
const LAG = 0.22; // seconds to settle on a new framing

const TRAUMA_DECAY = 1.5; // per second
const MAX_OFFSET = 0.22; // scene units at full trauma
const MAX_ROLL = 0.035; // radians at full trauma
const FOV_DECAY = 3.2; // per second
const FOV_PUNCH = 0.09; // fraction of the FOV removed at full kick

function noise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 120);
  private center = 0;
  private half = WIDE;
  private trauma = 0;
  private kick = 0;
  private time = 0;
  private motion = true;

  setReducedMotion(reduced: boolean) {
    this.motion = !reduced;
    if (reduced) this.trauma = this.kick = 0;
  }

  addTrauma(amount: number) {
    if (this.motion) this.trauma = Math.min(1, this.trauma + amount);
  }

  punch(amount: number) {
    if (this.motion) this.kick = Math.min(1, Math.max(this.kick, amount));
  }

  snap(a: number, b: number) {
    const [center, half] = this.target(a, b);
    this.center = center;
    this.half = half;
    this.apply();
  }

  // `delta` is real time: the camera stays live during hitstop.
  update(delta: number, a: number, b: number) {
    const [center, half] = this.target(a, b);
    const k = 1 - Math.exp(-delta / LAG);
    this.center += (center - this.center) * k;
    this.half += (half - this.half) * k;
    this.time += delta;
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * delta);
    this.kick = Math.max(0, this.kick - FOV_DECAY * delta);
    this.apply();
  }

  private target(a: number, b: number): [number, number] {
    const half = Math.min(WIDE, Math.max(TIGHT, Math.abs(a - b) / 2 + FRAME_PAD));
    const room = WIDE - half;
    return [Math.min(room, Math.max(-room, (a + b) / 2)), half];
  }

  private apply() {
    const cam = this.camera;
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const dist = this.half / (tan * cam.aspect);
    cam.fov = FOV * (1 - FOV_PUNCH * this.kick * this.kick);
    // Zooming in with the FOV pivots about the floor line, so feet stay put.
    const y = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * (1 - 2 * GROUND_MARGIN);
    cam.position.set(this.center, y, dist);
    cam.rotation.set(0, 0, 0);
    const shake = this.trauma * this.trauma;
    if (shake > 0) {
      const f = this.time * 30;
      cam.position.x += MAX_OFFSET * shake * noise(f, 1);
      cam.position.y += MAX_OFFSET * shake * noise(f, 2);
      cam.rotation.z += MAX_ROLL * shake * noise(f, 3);
    }
    cam.updateProjectionMatrix();
  }
}

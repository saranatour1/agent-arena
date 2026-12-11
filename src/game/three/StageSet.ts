import * as THREE from "three";
import type { StageId } from "../stages";
import { createSeededRandom } from "./renderer";
import { ARENA_HALF } from "./units";

// The 3D half of each stage: lights keyed to the painted backdrop, a shadow-
// catching floor so fighters ground into the painting, and a foreground layer
// of drifting particles in front of the fighters for depth.

type Look = {
  key: string; // main light, from the front-left
  rim: string; // back light that outlines silhouettes
  sky: string; // hemisphere top
  ground: string; // hemisphere bottom
  shadow: number; // floor shadow strength
  mote: { color: string; additive: boolean; size: number; fall: number; drift: number; stretch: number; count: number };
};

const LOOKS: Record<StageId, Look> = {
  temple: {
    key: "#ffe6cc", rim: "#ff9fc8", sky: "#ffd9e8", ground: "#5a3a3a", shadow: 0.42,
    mote: { color: "#ffb7d2", additive: false, size: 0.08, fall: 0.35, drift: 0.5, stretch: 1.4, count: 26 },
  },
  bamboo: {
    key: "#c6d8ff", rim: "#7dffb0", sky: "#9fb8e8", ground: "#1c2a24", shadow: 0.5,
    mote: { color: "#d8ff7a", additive: true, size: 0.07, fall: -0.05, drift: 0.35, stretch: 1, count: 22 },
  },
  neon: {
    key: "#e2d6ff", rim: "#ff3df2", sky: "#7a5cff", ground: "#2b1440", shadow: 0.45,
    mote: { color: "#bfe6ff", additive: true, size: 0.008, fall: 7, drift: 0.2, stretch: 22, count: 50 },
  },
  volcano: {
    key: "#ffc08a", rim: "#ff4a1a", sky: "#ff8a5a", ground: "#3a0d05", shadow: 0.5,
    mote: { color: "#ff9a3c", additive: true, size: 0.05, fall: -0.7, drift: 0.6, stretch: 1.6, count: 30 },
  },
};

const DEPTH_NEAR = 0.9;
const DEPTH_FAR = 2.6;

export class StageSet {
  readonly group = new THREE.Group();
  private readonly key: THREE.DirectionalLight;
  private readonly motes: THREE.InstancedMesh;
  private readonly moteState: { x: number; y: number; z: number; phase: number; speed: number }[] = [];
  private readonly look: Look;
  private readonly dummy = new THREE.Object3D();
  private time = 0;
  private reduced = false;

  constructor(stage: StageId) {
    const look = (this.look = LOOKS[stage]);
    this.group.add(new THREE.HemisphereLight(look.sky, look.ground, 1.05));

    this.key = new THREE.DirectionalLight(look.key, 3);
    this.key.position.set(-3.5, 7, 6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    const sc = this.key.shadow.camera;
    sc.left = -ARENA_HALF - 2;
    sc.right = ARENA_HALF + 2;
    sc.top = 6;
    sc.bottom = -4;
    sc.near = 1;
    sc.far = 20;
    this.key.shadow.bias = -0.0015;
    this.key.shadow.normalBias = 0.02;
    this.group.add(this.key, this.key.target);

    const rim = new THREE.DirectionalLight(look.rim, 2.2);
    rim.position.set(2.5, 3, -6);
    this.group.add(rim);

    // Invisible floor that only shows the shadows cast on it.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_HALF * 2 + 8, 6),
      new THREE.ShadowMaterial({ opacity: look.shadow, color: new THREE.Color("#0a0410") }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = -1;
    floor.receiveShadow = true;
    this.group.add(floor);

    const m = look.mote;
    const mat = new THREE.MeshBasicMaterial({
      color: m.color,
      transparent: true,
      opacity: m.additive ? 0.85 : 0.8,
      depthWrite: false,
      blending: m.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.motes = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 8), mat, m.count);
    this.motes.frustumCulled = false;
    const rng = createSeededRandom(stage.length * 97 + 13);
    for (let i = 0; i < m.count; i++) {
      this.moteState.push({
        x: (rng() * 2 - 1) * (ARENA_HALF + 1.5),
        y: rng() * 5,
        z: DEPTH_NEAR + rng() * (DEPTH_FAR - DEPTH_NEAR),
        phase: rng() * Math.PI * 2,
        speed: 0.6 + rng() * 0.8,
      });
    }
    this.group.add(this.motes);
    this.update(0);
  }

  setReducedMotion(reduced: boolean) {
    this.reduced = reduced;
    this.motes.visible = !reduced;
  }

  update(delta: number) {
    if (this.reduced) return;
    this.time += delta;
    const m = this.look.mote;
    const span = ARENA_HALF + 1.5;
    this.moteState.forEach((s, i) => {
      s.y -= m.fall * s.speed * delta;
      s.x += Math.sin(this.time * 0.7 + s.phase) * m.drift * delta;
      if (s.y < -0.2) s.y += 5.4;
      if (s.y > 5.2) s.y -= 5.4;
      if (s.x > span) s.x -= span * 2;
      if (s.x < -span) s.x += span * 2;
      const flicker = m.additive ? 0.7 + Math.sin(this.time * 3 * s.speed + s.phase) * 0.3 : 1;
      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(0, 0, m.stretch > 2 ? 0 : this.time * s.speed + s.phase);
      this.dummy.scale.set(m.size * flicker, m.size * m.stretch * flicker, 1);
      this.dummy.updateMatrix();
      this.motes.setMatrixAt(i, this.dummy.matrix);
    });
    this.motes.instanceMatrix.needsUpdate = true;
  }
}

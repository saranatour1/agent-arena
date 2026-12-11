import * as THREE from "three";
import type { CostumeId } from "../../../convex/game/progress";
import { CLAN, GOLD, INK, lookOf, type Combatant } from "../looks";
import type { Pose, Pt } from "../poses";
import { POSE, POSE_CENTER, POSE_GROUND } from "./units";

// A fighter as a 3D toon puppet. The 2D pose skeleton (src/game/poses.ts) still
// drives every animation; each bone becomes a lit, outlined limb, with back
// limbs set behind the body and front limbs in front of it, so the existing
// move set, victory dances and timing carry over unchanged.

const LIMB_Z = 0.17; // scene units between the body plane and each limb plane
const OUTLINE = 1.22; // outline hull scale (radial)

// Shared unit geometry: every limb is a scaled cylinder, every joint a scaled sphere.
const GEO = {
  bone: new THREE.CylinderGeometry(1, 1, 1, 12, 1, true),
  ball: new THREE.SphereGeometry(1, 16, 12),
  torso: new THREE.CylinderGeometry(1, 0.74, 1, 16, 1, false),
  cone: new THREE.ConeGeometry(1, 1, 10),
  ring: new THREE.TorusGeometry(1, 0.16, 8, 24),
  box: new THREE.BoxGeometry(1, 1, 1),
  cape: new THREE.PlaneGeometry(1, 1, 1, 6),
};

let toonRamp: THREE.DataTexture | null = null;
function ramp(): THREE.DataTexture {
  if (!toonRamp) {
    // Three bands: shadow, mid, lit — the arcade cel look of the 2D sprites.
    toonRamp = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 170, 170, 170, 255, 255, 255, 255, 255]), 3, 1);
    toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.needsUpdate = true;
  }
  return toonRamp;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

type Bone = { mesh: THREE.Mesh; a: keyof Pose | "S"; b: keyof Pose; z: number; r: number; toward?: number };
type Joint = { mesh: THREE.Mesh; at: keyof Pose; z: number };

export class FighterModel {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group(); // mirrored to face left/right
  private readonly bones: Bone[] = [];
  private readonly joints: Joint[] = [];
  private readonly feet: { mesh: THREE.Mesh; knee: keyof Pose; foot: keyof Pose; z: number }[] = [];
  private readonly torso: THREE.Mesh;
  private readonly neck: THREE.Mesh;
  private readonly head = new THREE.Group();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly outline = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide });
  private readonly sway: { obj: THREE.Object3D; amp: number; speed: number; base: number }[] = [];
  private readonly scale: number;
  private visor: THREE.MeshStandardMaterial | null = null;
  private cape: THREE.Mesh | null = null;
  private time = 0;

  constructor(
    readonly who: Combatant,
    costume: CostumeId = "crimson",
    size = 1,
  ) {
    const { look, outfit } = lookOf(who, costume);
    this.scale = look.scale * size;
    const sleeve = (look.sleeveW ?? 12.5) / 2;
    this.group.add(this.body);

    for (const [z, shade] of [[-LIMB_Z, 0.72], [LIMB_Z, 1]] as const) {
      const side = z < 0 ? "B" : "F";
      const c = (hex: string) => this.toon(hex, shade);
      this.bone("S", `e${side}` as keyof Pose, z, sleeve, c(look.upperArm));
      this.bone(`e${side}` as keyof Pose, `h${side}` as keyof Pose, z, 5.25, c(look.forearm));
      this.joint(`e${side}` as keyof Pose, z, 5.6, c(look.forearm));
      this.joint(`h${side}` as keyof Pose, z, side === "F" ? 7.6 : 6.8, c(look.hand));
      this.bone("P", `k${side}` as keyof Pose, z * 0.7, 8.25, c(look.thigh));
      this.bone(`k${side}` as keyof Pose, `f${side}` as keyof Pose, z * 0.7, 6.75, c(look.shin));
      this.joint(`k${side}` as keyof Pose, z * 0.7, 7.4, c(look.thigh));
      const foot = this.part(GEO.ball, c(look.foot));
      this.feet.push({ mesh: foot, knee: `k${side}` as keyof Pose, foot: `f${side}` as keyof Pose, z: z * 0.7 });
      if (who === "player" && outfit) this.flames(`k${side}` as keyof Pose, `f${side}` as keyof Pose, z * 0.7, outfit.flame);
    }
    this.joint("P", 0, 11, this.toon(look.thigh));

    this.torso = this.part(GEO.torso, this.toon(look.top));
    this.neck = this.part(GEO.bone, this.toon(look.skin));
    this.body.add(this.head);
    this.dressTorso();
    this.buildHead(look.skin, outfit?.band ?? "#d81e2a");
    if (who === "opus") this.buildCape();
  }

  // Place the puppet: pose in sprite units, x in scene units, facing ±1.
  setPose(p: Pose, x: number, face: 1 | -1, delta: number) {
    this.time += delta;
    this.group.position.x = x;
    this.body.scale.set(face * this.scale, this.scale, this.scale);
    const S: Pt = [p.N[0] + (p.P[0] - p.N[0]) * 0.1, p.N[1] + (p.P[1] - p.N[1]) * 0.1];
    const at = (k: keyof Pose | "S", z: number, out: THREE.Vector3) => {
      const q = k === "S" ? S : (p[k] as Pt);
      return out.set((q[0] - POSE_CENTER) * POSE, (POSE_GROUND - q[1]) * POSE, z);
    };

    for (const b of this.bones) {
      at(b.a, b.z, tmpA);
      at(b.b, b.z, tmpB);
      this.stretch(b.mesh, tmpA, tmpB, b.r);
    }
    for (const j of this.joints) at(j.at, j.z, j.mesh.position);
    for (const f of this.feet) {
      at(f.knee, f.z, tmpA);
      at(f.foot, f.z, tmpB);
      tmpDir.subVectors(tmpB, tmpA).normalize();
      // The foot points forward, perpendicular to the shin, lifted a little toward the knee.
      const fx = -tmpDir.y;
      const fy = tmpDir.x;
      f.mesh.position.set(tmpB.x + 5.5 * POSE * fx - 3 * POSE * tmpDir.x, tmpB.y + 5.5 * POSE * fy - 3 * POSE * tmpDir.y, f.z);
      f.mesh.rotation.set(0, 0, Math.atan2(fy, fx));
      f.mesh.scale.set(10 * POSE, 5.4 * POSE, 6.5 * POSE);
    }

    at("P", 0, tmpA);
    at("N", 0, tmpB);
    this.stretch(this.torso, tmpA, tmpB, 16.5, 10);
    at("N", 0, tmpA);
    at("H", 0, tmpB);
    tmpB.lerpVectors(tmpA, tmpB, 0.6);
    this.stretch(this.neck, tmpA, tmpB, 5);
    at("H", 0, this.head.position);
    this.head.rotation.z = Math.atan2(p.N[1] - p.H[1], p.H[0] - p.N[0]) - Math.PI / 2;

    for (const s of this.sway) s.obj.rotation.z = s.base + Math.sin(this.time * s.speed) * s.amp;
    this.syncFlames(p);
    if (this.visor) this.visor.emissiveIntensity = 1.6 + (p.glow ?? 0) * 4;
    if (this.cape) {
      at("N", -LIMB_Z * 1.4, tmpA);
      at("P", -LIMB_Z * 1.4, tmpB);
      const billow = p.billow ?? 0;
      const len = tmpA.distanceTo(tmpB) * 2.05;
      this.cape.position.set((tmpA.x + tmpB.x) / 2 - 0.12 - billow * 0.25, tmpA.y - len / 2 + 0.05, -LIMB_Z * 1.4);
      this.cape.scale.set(0.62 + billow * 0.35, len, 1);
      this.cape.rotation.set(0, 0, -0.12 - billow * 0.5 - Math.sin(this.time * 2.2) * 0.04);
    }
  }

  // World-space position of the leading hand (for charge-up effects).
  handPosition(out: THREE.Vector3): THREE.Vector3 {
    const hand = this.joints.find((j) => j.at === "hF");
    return hand ? hand.mesh.getWorldPosition(out) : this.group.getWorldPosition(out);
  }

  dispose() {
    for (const m of this.materials.values()) m.dispose();
    this.outline.dispose();
  }

  // ------------------------------------------------------------- building

  private toon(hex: string, shade = 1): THREE.Material {
    const key = `${hex}/${shade}`;
    let m = this.materials.get(key);
    if (!m) {
      const color = new THREE.Color(hex).multiplyScalar(shade);
      m = new THREE.MeshToonMaterial({ color, gradientMap: ramp() });
      this.materials.set(key, m);
    }
    return m;
  }

  private glow(hex: string, intensity = 1.8): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: intensity, roughness: 0.4 });
    this.materials.set(`glow-${hex}-${this.materials.size}`, m);
    return m;
  }

  private part(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.body, outline = true) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    if (outline) {
      const hull = new THREE.Mesh(geo, this.outline);
      hull.scale.set(OUTLINE, geo === GEO.bone || geo === GEO.torso ? 1 : OUTLINE, OUTLINE);
      mesh.add(hull);
    }
    parent.add(mesh);
    return mesh;
  }

  private bone(a: Bone["a"], b: keyof Pose, z: number, r: number, mat: THREE.Material) {
    this.bones.push({ mesh: this.part(GEO.bone, mat), a, b, z, r });
  }

  private joint(at: keyof Pose, z: number, r: number, mat: THREE.Material) {
    const mesh = this.part(GEO.ball, mat);
    mesh.scale.setScalar(r * POSE);
    this.joints.push({ mesh, at, z });
  }

  // Stretch a unit cylinder from a to b with radius r (and optional depth d) in sprite units.
  private stretch(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, r: number, d = r) {
    tmpDir.subVectors(b, a);
    const len = Math.max(1e-4, tmpDir.length());
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, tmpDir.multiplyScalar(1 / len));
    mesh.scale.set(r * POSE, len, d * POSE);
  }

  private flames(knee: keyof Pose, foot: keyof Pose, z: number, [a, b]: [string, string]) {
    // Two flame licks on each shin: unlit, so they read as glowing paint.
    for (const [t, hex, s] of [[0.55, a, 1], [0.82, b, 0.8]] as const) {
      const mat = new THREE.MeshBasicMaterial({ color: hex });
      this.materials.set(`flame-${knee}-${t}`, mat);
      const mesh = new THREE.Mesh(GEO.cone, mat);
      mesh.scale.set(4 * POSE * s, 12 * POSE * s, 2 * POSE);
      this.flameBones.push({ mesh, knee, foot, z: z + 0.07 * Math.sign(z || 1), t });
      this.body.add(mesh);
    }
  }
  private readonly flameBones: { mesh: THREE.Mesh; knee: keyof Pose; foot: keyof Pose; z: number; t: number }[] = [];

  private dressTorso() {
    const sash = this.who === "player" ? "#111" : this.who === "jev" ? "#2a2e38" : this.who === "opus" ? GOLD : this.who === "sonnet" ? "#3a1d0d" : CLAN;
    // Belt: a ring around the hips, kept upright by parenting it to the torso.
    const belt = this.part(GEO.ring, this.toon(sash), this.torso, false);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = -0.44;
    belt.scale.set(0.8, 0.8, 0.28);
    if (this.who === "haiku" || this.who === "sonnet" || this.who === "opus") {
      // Claude clan sash across the chest.
      const s = this.part(GEO.box, this.toon(this.who === "opus" ? CLAN : CLAN), this.torso, false);
      s.scale.set(0.3, 1.15, 1.08);
      s.rotation.z = -0.65;
      s.position.y = 0.02;
    }
    if (this.who === "sonnet") {
      const ruff = this.part(GEO.ring, this.toon("#fbf7ee"), this.torso);
      ruff.rotation.x = Math.PI / 2;
      ruff.position.y = 0.5;
      ruff.scale.set(0.72, 0.72, 0.5);
    }
    if (this.who === "opus") {
      for (const z of [-1, 1]) {
        const pad = this.part(GEO.ball, this.toon(GOLD), this.torso);
        pad.scale.set(0.62, 0.1, 0.55);
        pad.position.set(0, 0.48, z * 0.78);
      }
    }
    if (this.who === "jev") {
      const strip = new THREE.Mesh(GEO.box, this.glow("#5dff7a", 2.4));
      strip.scale.set(0.08, 0.7, 1.02);
      strip.position.set(0.55, 0.05, 0);
      this.torso.add(strip);
    }
  }

  private buildHead(skin: string, band: string) {
    const R = 14 * POSE; // skull radius
    const h = this.head;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, outline = true) => this.part(geo, mat, h, outline);
    const eye = (hex = "#111") => {
      for (const z of [-1, 1]) {
        // A flattened bead sitting on the skull surface, one per side.
        const e = new THREE.Mesh(GEO.ball, this.toon(hex));
        e.position.set(0.62, 0.12, z * 0.78).normalize().multiplyScalar(R * 1.0);
        e.scale.set(R * 0.2, R * 0.13, R * 0.09);
        e.lookAt(e.position.clone().multiplyScalar(2));
        e.rotateZ(Math.PI / 2);
        h.add(e);
      }
    };
    const skull = (hex: string, r = R) => add(GEO.ball, this.toon(hex)).scale.setScalar(r);

    switch (this.who) {
      case "player": {
        skull(skin);
        const hair = this.toon("#111");
        for (let i = 0; i < 6; i++) {
          const spike = add(GEO.cone, hair);
          const a = -0.9 + i * 0.45;
          spike.scale.set(R * 0.42, R * 1.05, R * 0.42);
          spike.position.set(Math.sin(a) * R * 0.75 - R * 0.15, Math.cos(a) * R * 0.75 + R * 0.25, (i % 2 ? 0.3 : -0.3) * R);
          spike.rotation.z = -a;
        }
        const cap = add(GEO.ball, hair);
        cap.scale.set(R * 1.04, R * 0.78, R * 1.04);
        cap.position.set(-R * 0.12, R * 0.34, 0);
        const ring = add(GEO.ring, this.toon(band), false);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = R * 0.5;
        ring.scale.set(R * 0.92, R * 0.92, R * 1.6);
        this.tails(band, R);
        eye();
        break;
      }
      case "haiku": {
        skull("#2ec5e8", R * 1.08);
        const face = add(GEO.ball, this.toon(skin), false);
        face.scale.set(R * 0.55, R * 0.36, R * 0.8);
        face.position.set(R * 0.62, R * 0.18, 0);
        const mask = add(GEO.ball, this.toon("#efe6d8"), false);
        mask.scale.set(R * 0.6, R * 0.45, R * 0.9);
        mask.position.set(R * 0.55, -R * 0.42, 0);
        const flower = new THREE.Mesh(GEO.ball, this.toon("#ff9fc8"));
        flower.scale.setScalar(R * 0.22);
        flower.position.set(-R * 0.4, R * 0.78, R * 0.55);
        h.add(flower);
        this.tails("#1785a6", R);
        eye();
        break;
      }
      case "sonnet": {
        skull(skin);
        const hair = add(GEO.ball, this.toon("#8a3b1c"));
        hair.scale.set(R * 1.08, R * 0.9, R * 1.08);
        hair.position.set(-R * 0.2, R * 0.25, 0);
        const beard = add(GEO.cone, this.toon("#8a3b1c"));
        beard.scale.set(R * 0.28, R * 0.6, R * 0.3);
        beard.position.set(R * 0.62, -R * 0.82, 0);
        beard.rotation.z = Math.PI;
        const quill = add(GEO.cone, this.toon("#fbf7ee"));
        quill.scale.set(R * 0.22, R * 1.5, R * 0.08);
        quill.position.set(-R * 0.95, R * 1.15, R * 0.45);
        quill.rotation.z = 0.85;
        this.sway.push({ obj: quill, amp: 0.06, speed: 3, base: 0.85 });
        eye();
        break;
      }
      case "opus": {
        skull(skin);
        const white = this.toon("#ece8f4");
        const hair = add(GEO.ball, white);
        hair.scale.set(R * 0.7, R * 1.0, R * 1.02);
        hair.position.set(-R * 0.45, -R * 0.05, 0);
        const beard = add(GEO.cone, white);
        beard.scale.set(R * 0.55, R * 1.1, R * 0.6);
        beard.position.set(R * 0.45, -R * 0.95, 0);
        beard.rotation.z = Math.PI - 0.3;
        const gold = this.toon(GOLD);
        const band2 = add(GEO.bone, gold);
        band2.scale.set(R * 1.02, R * 0.34, R * 1.02);
        band2.position.y = R * 0.62;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          const point = add(GEO.cone, gold);
          point.scale.set(R * 0.22, R * (i === 0 ? 0.95 : 0.62), R * 0.22);
          point.position.set(Math.cos(a) * R * 0.92, R * (i === 0 ? 1.18 : 1.05), Math.sin(a) * R * 0.92);
        }
        const gem = new THREE.Mesh(GEO.ball, this.glow(CLAN, 1.2));
        gem.scale.setScalar(R * 0.15);
        gem.position.set(R * 1.02, R * 0.62, 0);
        h.add(gem);
        eye("#b77dff");
        break;
      }
      case "jev": {
        skull("#15171c", R * 1.04);
        this.visor = this.glow("#5dff7a", 1.6);
        const visor = add(GEO.box, this.visor, false);
        visor.scale.set(R * 0.5, R * 0.42, R * 1.6);
        visor.position.set(R * 0.86, R * 0.15, 0);
        const antenna = add(GEO.bone, this.toon(INK), false);
        antenna.scale.set(R * 0.07, R * 0.95, R * 0.07);
        antenna.position.set(-R * 0.6, R * 1.25, 0);
        antenna.rotation.z = 0.4;
        const tip = new THREE.Mesh(GEO.ball, this.visor);
        tip.scale.setScalar(R * 0.2);
        tip.position.set(-R * 0.82, R * 1.7, 0);
        h.add(tip);
        break;
      }
    }
  }

  // Two cloth tails trailing from the back of the head, swaying forever.
  private tails(hex: string, R: number) {
    const pivot = new THREE.Group();
    pivot.position.set(-R * 0.95, R * 0.25, 0);
    this.head.add(pivot);
    for (const [i, a] of [[0, 0.25], [1, -0.35]] as const) {
      const tail = this.part(GEO.box, this.toon(hex), pivot, false);
      tail.scale.set(R * 1.3, R * 0.22, R * 0.06);
      tail.position.set(-R * 0.6, -i * R * 0.3, 0);
      tail.rotation.z = a;
    }
    this.sway.push({ obj: pivot, amp: 0.16, speed: 7, base: 0 });
  }

  private buildCape() {
    const mat = new THREE.MeshToonMaterial({ color: "#2a1450", gradientMap: ramp(), side: THREE.DoubleSide });
    this.materials.set("cape", mat);
    const cape = new THREE.Mesh(GEO.cape, mat);
    cape.castShadow = true;
    cape.geometry = GEO.cape;
    this.body.add(cape);
    this.cape = cape;
  }

  // Flames ride their shins.
  private syncFlames(p: Pose) {
    for (const f of this.flameBones) {
      const k = p[f.knee] as Pt;
      const ft = p[f.foot] as Pt;
      const x = k[0] + (ft[0] - k[0]) * f.t;
      const y = k[1] + (ft[1] - k[1]) * f.t;
      f.mesh.position.set((x - POSE_CENTER) * POSE + 2 * POSE, (POSE_GROUND - y) * POSE, f.z);
      f.mesh.rotation.z = Math.atan2(ft[1] - k[1], k[0] - ft[0]) - Math.PI / 2;
    }
  }
}

export function disposeSharedFighterGeometry() {
  for (const g of Object.values(GEO)) g.dispose();
  toonRamp?.dispose();
  toonRamp = null;
}

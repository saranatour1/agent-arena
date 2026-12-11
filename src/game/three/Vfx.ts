import * as THREE from "three";
import { createSeededRandom } from "./renderer";

// Pooled, allocation-free combat effects (threejs-aaa-vfx-builder): every
// effect is layered from a few sprite kinds (hot core, streak shards,
// shockwave ring, hex shield, smoke, confetti) plus a pooled point light, and
// uses its own silhouette so punches, kicks, blocks, specials and KOs read
// differently. Effects run on real time, so they stay live during hitstop.

const POOL = 260;

type Tex = "glow" | "streak" | "ring" | "hex" | "smoke" | "square";

type P = {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  live: boolean;
  age: number;
  life: number;
  vel: THREE.Vector3;
  drag: number;
  gravity: number;
  size0: number;
  size1: number;
  aspect: number; // width / height; streaks are long
  alpha: number;
  fadeIn: number; // fraction of life spent fading in
  spin: number;
  alignToVelocity: boolean;
};

type Spawn = {
  tex: Tex;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size0: number;
  size1: number;
  color: THREE.ColorRepresentation;
  alpha?: number;
  aspect?: number;
  drag?: number;
  gravity?: number;
  additive?: boolean;
  fadeIn?: number;
  spin?: number;
  rotation?: number;
  align?: boolean;
};

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, w = size) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = size;
  const g = c.getContext("2d");
  if (g) draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeTextures(): Record<Tex, THREE.Texture> {
  const radial = (g: CanvasRenderingContext2D, s: number, stops: [number, string][]) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    for (const [o, c] of stops) grad.addColorStop(o, c);
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  };
  return {
    glow: canvasTexture(128, (g, s) =>
      radial(g, s, [[0, "rgba(255,255,255,1)"], [0.22, "rgba(255,255,255,0.85)"], [0.5, "rgba(255,255,255,0.25)"], [1, "rgba(255,255,255,0)"]]),
    ),
    streak: canvasTexture(
      32,
      (g, s) => {
        const grad = g.createLinearGradient(0, 0, 128, 0);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(0.65, "rgba(255,255,255,0.9)");
        grad.addColorStop(0.85, "rgba(255,255,255,1)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(0, s / 2);
        g.lineTo(100, s * 0.15);
        g.lineTo(128, s / 2);
        g.lineTo(100, s * 0.85);
        g.closePath();
        g.fill();
      },
      128,
    ),
    ring: canvasTexture(128, (g, s) => {
      g.strokeStyle = "rgba(255,255,255,1)";
      g.lineWidth = 7;
      g.shadowColor = "white";
      g.shadowBlur = 10;
      g.beginPath();
      g.arc(s / 2, s / 2, s / 2 - 12, 0, Math.PI * 2);
      g.stroke();
    }),
    hex: canvasTexture(128, (g, s) => {
      g.strokeStyle = "rgba(255,255,255,1)";
      g.fillStyle = "rgba(255,255,255,0.18)";
      g.lineWidth = 6;
      g.shadowColor = "white";
      g.shadowBlur = 8;
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        g.lineTo(s / 2 + Math.cos(a) * (s / 2 - 10), s / 2 + Math.sin(a) * (s / 2 - 10));
      }
      g.closePath();
      g.fill();
      g.stroke();
    }),
    smoke: canvasTexture(64, (g, s) =>
      radial(g, s, [[0, "rgba(255,255,255,0.55)"], [0.6, "rgba(255,255,255,0.22)"], [1, "rgba(255,255,255,0)"]]),
    ),
    square: canvasTexture(8, (g, s) => {
      g.fillStyle = "white";
      g.fillRect(0, 0, s, s);
    }),
  };
}

const HOT = new THREE.Color("#fff6d8");
const BLOCK = new THREE.Color("#5ee9ff");

export class Vfx {
  readonly group = new THREE.Group();
  private readonly tex = makeTextures();
  private readonly pool: P[] = [];
  private readonly flash: THREE.PointLight;
  private flashLife = 0;
  private flashAge = 0;
  private flashPeak = 0;
  private rng = createSeededRandom(7);
  private density = 1;
  private cursor = 0;

  // Projectiles: one per side, each a hot core, a coloured halo and a trail.
  private readonly orbs: { core: THREE.Sprite; halo: THREE.Sprite; trail: THREE.Sprite[]; light: THREE.PointLight; hist: THREE.Vector3[]; on: boolean }[] = [];
  // Special charge-up glow in the attacker's hand.
  private readonly charges: THREE.Sprite[] = [];
  private pillar: THREE.Mesh | null = null;
  private pillarAge = 0;

  constructor() {
    for (let i = 0; i < POOL; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.tex.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 10;
      this.group.add(sprite);
      this.pool.push({
        sprite, mat, live: false, age: 0, life: 1, vel: new THREE.Vector3(), drag: 0, gravity: 0,
        size0: 1, size1: 1, aspect: 1, alpha: 1, fadeIn: 0, spin: 0, alignToVelocity: false,
      });
    }
    this.flash = new THREE.PointLight("#ffffff", 0, 6, 1.6);
    this.flash.position.set(0, 1.5, 1);
    this.group.add(this.flash);

    for (let i = 0; i < 2; i++) {
      const additive = (map: THREE.Texture, color: THREE.ColorRepresentation) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        s.visible = false;
        s.renderOrder = 11;
        this.group.add(s);
        return s;
      };
      const light = new THREE.PointLight("#ffffff", 0, 5, 1.4);
      this.group.add(light);
      this.orbs.push({
        core: additive(this.tex.glow, HOT),
        halo: additive(this.tex.glow, "#ffffff"),
        trail: Array.from({ length: 7 }, () => additive(this.tex.glow, "#ffffff")),
        light,
        hist: Array.from({ length: 7 }, () => new THREE.Vector3()),
        on: false,
      });
      this.charges.push(additive(this.tex.glow, "#ffffff"));
    }
  }

  setReducedMotion(reduced: boolean) {
    this.density = reduced ? 0.35 : 1;
  }

  // ------------------------------------------------------------ events

  // A landed or blocked strike. `dir` is the attacker's facing (+1 hits rightward).
  impact(x: number, y: number, dir: 1 | -1, power: number, color: THREE.ColorRepresentation, kind: "punch" | "kick" | "special", blocked: boolean) {
    const z = 0.35;
    if (blocked) {
      // Block: a cyan hex shield facing the attacker, with a few deflected chips.
      this.spawn({ tex: "hex", x: x - dir * 0.08, y, z, life: 0.26, size0: 0.55, size1: 0.95, color: BLOCK, alpha: 0.95 });
      this.spawn({ tex: "glow", x, y, z, life: 0.14, size0: 0.7, size1: 0.3, color: "#dffaff" });
      this.shards(x, y, z, -dir, 6, 2.2, 0.16, BLOCK, 1.1);
      this.light(BLOCK, 0.8, 0.12, x, y);
      return;
    }
    const big = kind === "special";
    // Anticipation already happened in the attacker's wind-up; this is the climax.
    this.spawn({ tex: "glow", x, y, z, life: 0.12 + power * 0.04, size0: 0.5 + power * 0.5, size1: 1.2 + power * 0.9, color: HOT });
    this.spawn({ tex: "glow", x, y, z: z - 0.05, life: 0.3, size0: 0.9, size1: 1.8 + power, color, alpha: 0.7 });
    if (kind === "kick" || big) {
      this.spawn({ tex: "ring", x, y, z, life: big ? 0.42 : 0.28, size0: 0.25, size1: big ? 2.6 : 1.5, color: big ? color : "#ffd27a", alpha: 0.9 });
    }
    // Shards fly away from the attacker in a cone: punches spray tight, kicks wide.
    const count = kind === "punch" ? 9 : kind === "kick" ? 13 : 20;
    const spread = kind === "punch" ? 0.75 : kind === "kick" ? 1.25 : Math.PI;
    this.shards(x, y, z, dir, count, 4.5 + power * 2.5, spread, kind === "special" ? color : "#ffb347", 1);
    if (big) {
      for (let i = 0; i < 6 * this.density; i++) {
        const a = this.rng() * Math.PI * 2;
        this.spawn({
          tex: "smoke", x: x + Math.cos(a) * 0.2, y: y + Math.sin(a) * 0.2, z: z - 0.1,
          vx: Math.cos(a) * 0.8, vy: Math.sin(a) * 0.8 + 0.4, life: 0.7 + this.rng() * 0.3,
          size0: 0.5, size1: 1.4, color, alpha: 0.35, drag: 2.5, additive: false,
        });
      }
    }
    this.light(kind === "special" ? color : "#ffcf80", 1 + power * 1.4, 0.14 + power * 0.06, x, y);
  }

  ko(x: number, y: number, color: THREE.ColorRepresentation) {
    this.spawn({ tex: "glow", x, y, z: 0.4, life: 0.3, size0: 1.2, size1: 3.6, color: "#ffffff", alpha: 0.6 });
    this.spawn({ tex: "ring", x, y, z: 0.4, life: 0.55, size0: 0.4, size1: 4.2, color: "#ffffff" });
    this.spawn({ tex: "ring", x, y, z: 0.35, life: 0.7, size0: 0.2, size1: 3, color, fadeIn: 0.15 });
    this.shards(x, y, 0.4, 1, 14, 7, Math.PI, "#ffe9a8", 1.3);
    this.shards(x, y, 0.4, -1, 14, 7, Math.PI, color, 1.3);
    this.light("#ffffff", 3, 0.3, x, y);
  }

  // Sub-agents arriving: a smoke puff where each one appears.
  puff(x: number, color: THREE.ColorRepresentation) {
    for (let i = 0; i < 7 * this.density; i++) {
      const a = this.rng() * Math.PI;
      this.spawn({
        tex: "smoke", x, y: 0.5, z: 0.3, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 0.9, life: 0.6,
        size0: 0.4, size1: 1.1, color, alpha: 0.5, drag: 3, additive: false,
      });
    }
    this.spawn({ tex: "glow", x, y: 0.6, z: 0.3, life: 0.25, size0: 0.4, size1: 1.4, color });
  }

  // Match won: a light pillar on the winner and a confetti burst.
  victory(x: number, color: THREE.ColorRepresentation) {
    if (!this.pillar) {
      const grad = canvasTexture(64, (g, s) => {
        const lg = g.createLinearGradient(0, 0, 0, s);
        lg.addColorStop(0, "rgba(255,255,255,0)");
        lg.addColorStop(0.75, "rgba(255,255,255,0.18)");
        lg.addColorStop(1, "rgba(255,255,255,0.5)");
        g.fillStyle = lg;
        g.fillRect(0, 0, s, s);
      });
      const mat = new THREE.MeshBasicMaterial({
        map: grad, color, transparent: true, opacity: 0, depthWrite: false, side: THREE.FrontSide, blending: THREE.AdditiveBlending,
      });
      this.pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.95, 9, 24, 1, true), mat);
      this.group.add(this.pillar);
    }
    this.pillar.position.set(x, 4.5, -0.2);
    this.pillarAge = 0;
    const palette = [color, "#ffd23f", "#ffffff", "#ff5fa2", "#38e1ff"];
    for (let i = 0; i < 46 * this.density; i++) {
      const a = Math.PI / 2 + (this.rng() - 0.5) * 2.2;
      const v = 4 + this.rng() * 4;
      this.spawn({
        tex: "square", x, y: 1.2, z: 0.2 + (this.rng() - 0.5) * 1.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 2 + this.rng(), size0: 0.09, size1: 0.07, aspect: 0.6, color: palette[i % palette.length],
        gravity: 6, drag: 1.6, additive: false, spin: (this.rng() - 0.5) * 16,
      });
    }
    this.light(color, 4, 0.6, x, 2);
  }

  // ------------------------------------------------------------ per frame

  // Keep projectile orbs on their engine positions (scene units).
  projectile(side: 0 | 1, at: THREE.Vector3 | null, color: THREE.ColorRepresentation, delta: number) {
    const o = this.orbs[side];
    if (!at) {
      if (o.on) {
        o.on = false;
        o.core.visible = o.halo.visible = false;
        for (const t of o.trail) t.visible = false;
        o.light.intensity = 0;
      }
      return;
    }
    if (!o.on) {
      for (const h of o.hist) h.copy(at);
      o.on = true;
    }
    for (let i = o.hist.length - 1; i > 0; i--) o.hist[i].copy(o.hist[i - 1]);
    o.hist[0].copy(at);
    const pulse = 1 + Math.sin(performance.now() / 45) * 0.08;
    o.core.visible = o.halo.visible = true;
    o.core.position.copy(at);
    o.core.scale.setScalar(0.55 * pulse);
    o.halo.position.copy(at);
    o.halo.scale.setScalar(1.35 * pulse);
    o.halo.material.color.set(color);
    o.trail.forEach((t, i) => {
      t.visible = true;
      t.position.copy(o.hist[i]);
      t.scale.setScalar(0.9 * (1 - i / o.trail.length));
      t.material.color.set(color);
      t.material.opacity = 0.55 * (1 - i / o.trail.length);
    });
    o.light.color.set(color);
    o.light.intensity = 1.8;
    o.light.position.copy(at);
    if (delta > 0 && this.rng() < 0.6 * this.density) {
      this.spawn({ tex: "glow", x: at.x, y: at.y + (this.rng() - 0.5) * 0.3, z: at.z, life: 0.3, size0: 0.22, size1: 0.02, color, vy: 0.6 });
    }
  }

  // Wind-up glow in the hand during a special's startup (0–1), hidden at null.
  charge(side: 0 | 1, at: THREE.Vector3 | null, t: number, color: THREE.ColorRepresentation) {
    const s = this.charges[side];
    s.visible = at !== null;
    if (!at) return;
    s.position.copy(at);
    s.scale.setScalar(0.2 + t * 0.75);
    s.material.color.set(color);
    s.material.opacity = 0.4 + t * 0.6;
    // Inward suction: sparks drawn toward the hand.
    if (this.rng() < 0.7 * this.density) {
      const a = this.rng() * Math.PI * 2;
      const r = 0.7;
      this.spawn({
        tex: "streak", x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r, z: at.z,
        vx: -Math.cos(a) * r * 4, vy: -Math.sin(a) * r * 4, life: 0.22, size0: 0.08, size1: 0.04, aspect: 5,
        color, align: true,
      });
    }
  }

  update(delta: number) {
    for (const p of this.pool) {
      if (!p.live) continue;
      p.age += delta;
      if (p.age >= p.life) {
        p.live = false;
        p.sprite.visible = false;
        continue;
      }
      const k = p.age / p.life;
      const damp = Math.exp(-p.drag * delta);
      p.vel.x *= damp;
      p.vel.y = p.vel.y * damp - p.gravity * delta;
      p.vel.z *= damp;
      p.sprite.position.addScaledVector(p.vel, delta);
      const ease = 1 - (1 - k) * (1 - k);
      const size = p.size0 + (p.size1 - p.size0) * ease;
      p.sprite.scale.set(size * p.aspect, size, 1);
      const fade = p.fadeIn > 0 && k < p.fadeIn ? k / p.fadeIn : 1 - Math.max(0, (k - p.fadeIn) / (1 - p.fadeIn)) ** 1.6;
      p.mat.opacity = p.alpha * fade;
      if (p.alignToVelocity) {
        // Screen-space angle of the velocity: streaks point where they travel.
        p.mat.rotation = Math.atan2(p.vel.y, p.vel.x);
      } else if (p.spin) {
        p.mat.rotation += p.spin * delta;
      }
    }
    if (this.flashAge < this.flashLife) {
      this.flashAge += delta;
      const k = Math.min(1, this.flashAge / this.flashLife);
      this.flash.intensity = this.flashPeak * (1 - k) * (1 - k);
    } else {
      this.flash.intensity = 0;
    }
    if (this.pillar) {
      this.pillarAge += delta;
      const m = this.pillar.material as THREE.MeshBasicMaterial;
      m.opacity = Math.min(0.45, this.pillarAge * 0.9) * (0.85 + Math.sin(this.pillarAge * 5) * 0.15);
      this.pillar.rotation.y += delta * 0.6;
    }
  }

  activeCount() {
    let n = 0;
    for (const p of this.pool) if (p.live) n++;
    return n;
  }

  dispose() {
    for (const t of Object.values(this.tex)) t.dispose();
    for (const p of this.pool) p.mat.dispose();
    for (const o of this.orbs) for (const s of [o.core, o.halo, ...o.trail]) s.material.dispose();
    for (const c of this.charges) c.material.dispose();
    if (this.pillar) {
      this.pillar.geometry.dispose();
      const m = this.pillar.material as THREE.MeshBasicMaterial;
      m.map?.dispose();
      m.dispose();
    }
  }

  // ------------------------------------------------------------ internals

  private shards(x: number, y: number, z: number, dir: number, count: number, speed: number, spread: number, color: THREE.ColorRepresentation, size: number) {
    const n = Math.max(2, Math.round(count * this.density));
    for (let i = 0; i < n; i++) {
      const a = (dir > 0 ? 0 : Math.PI) + (this.rng() - 0.5) * 2 * spread;
      const v = speed * (0.55 + this.rng() * 0.6);
      this.spawn({
        tex: "streak", x, y, z: z + (this.rng() - 0.5) * 0.2, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 0.6,
        life: 0.18 + this.rng() * 0.16, size0: 0.09 * size, size1: 0.05 * size, aspect: 5.5, color: i % 3 ? color : HOT,
        drag: 5, gravity: 3, align: true,
      });
    }
  }

  private light(color: THREE.ColorRepresentation, peak: number, life: number, x: number, y: number) {
    this.flash.color.set(color);
    this.flash.position.set(x, y, 1.1);
    this.flashPeak = Math.max(peak, this.flashAge < this.flashLife ? this.flash.intensity : 0);
    this.flashLife = life;
    this.flashAge = 0;
  }

  private spawn(s: Spawn) {
    // Round-robin over the pool: the oldest effect gives way under heavy load.
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % POOL;
    p.live = true;
    p.age = 0;
    p.life = s.life;
    p.vel.set(s.vx ?? 0, s.vy ?? 0, s.vz ?? 0);
    p.drag = s.drag ?? 0;
    p.gravity = s.gravity ?? 0;
    p.size0 = s.size0;
    p.size1 = s.size1;
    p.aspect = s.aspect ?? 1;
    p.alpha = s.alpha ?? 1;
    p.fadeIn = s.fadeIn ?? 0;
    p.spin = s.spin ?? 0;
    p.alignToVelocity = s.align ?? false;
    p.mat.map = this.tex[s.tex];
    p.mat.color.set(s.color);
    p.mat.blending = s.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending;
    p.mat.rotation = s.rotation ?? (s.align ? Math.atan2(p.vel.y, p.vel.x) : 0);
    p.mat.opacity = p.fadeIn > 0 ? 0 : p.alpha;
    p.sprite.position.set(s.x, s.y, s.z);
    p.sprite.scale.set(s.size0 * p.aspect, s.size0, 1);
    p.sprite.visible = true;
  }
}

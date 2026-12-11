import * as THREE from "three";
import { FIGHTERS } from "../../../convex/game/fighters";
import type { CostumeId } from "../../../convex/game/progress";
import { colorOf, type Combatant } from "../looks";
import { POSES } from "../poses";
import { facing, MOVESET, type GameEvent, type World } from "../rt/engine";
import { HIT_HEIGHT } from "../rt/fx";
import { arenaPose } from "../rt/pose";
import type { StageId } from "../stages";
import { CameraRig } from "./CameraRig";
import { disposeSharedFighterGeometry, FighterModel } from "./FighterModel";
import { createRenderer, disposeObject3D, resizeRenderer } from "./renderer";
import { StageSet } from "./StageSet";
import { POSE, sceneX } from "./units";
import { Vfx } from "./Vfx";

// The fight's 3D layer. The fixed-step engine stays the single source of truth
// (and PvP lockstep depends on it being deterministic); this class only reads
// the World each frame and turns engine events into camera and effect cues.

export type ArenaSetup = { sides: Combatant[]; costumes: [CostumeId, CostumeId]; stage: StageId };

const ASSIST_SIZE = 0.62; // sub-agents are mini Haikus
const PROJECTILE_Y = 112 * POSE;

// How hard each event hits the camera: trauma (shake, squared) and FOV punch.
const TRAUMA = { punch: 0.2, kick: 0.32, special: 0.6, block: 0.1, launch: 0.12, summon: 0.3, ko: 0.85 };
const PUNCH = { punch: 0, kick: 0.35, special: 0.85, ko: 1 };

declare global {
  interface Window {
    __THREE_GAME_DIAGNOSTICS__?: Record<string, unknown>;
    __THREE_GAME_TEST_HOOKS__?: { set: (side: 0 | 1, patch: { meter?: number; hp?: number }) => void };
  }
}

export class ArenaRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly rig = new CameraRig();
  private readonly stage: StageSet;
  private readonly vfx = new Vfx();
  private readonly fighters: [FighterModel, FighterModel];
  private readonly assists: FighterModel[] = [];
  private readonly seenAssists = new Set<number>();
  private readonly colors: [string, string];
  private readonly tmp = new THREE.Vector3();
  private readonly projected = new THREE.Vector3();
  private readonly motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private celebrated = false;
  private snapped = false;
  private frames = 0;
  private readonly testPatches: { side: 0 | 1; patch: { meter?: number; hp?: number } }[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly setup: ArenaSetup,
  ) {
    this.renderer = createRenderer(canvas);
    this.stage = new StageSet(setup.stage);
    this.fighters = [new FighterModel(setup.sides[0], setup.costumes[0]), new FighterModel(setup.sides[1], setup.costumes[1])];
    this.colors = [colorOf(setup.sides[0]), colorOf(setup.sides[1])];
    this.scene.add(this.stage.group, this.vfx.group, this.fighters[0].group, this.fighters[1].group);
    this.applyMotionPreference();
    this.motionQuery.addEventListener("change", this.applyMotionPreference);
    resizeRenderer(this.renderer, this.rig.camera);
    if (import.meta.env.DEV) {
      // Dev-only QA hook (threejs-qa-release): set meter/hp to reach specials and KOs quickly.
      window.__THREE_GAME_TEST_HOOKS__ = { set: (side, patch) => this.testPatches.push({ side, patch }) };
    }
  }

  // Game events from one engine step, while `w` is the world right after it.
  trigger(events: GameEvent[], w: World) {
    for (const e of events) {
      switch (e.type) {
        case "hit":
        case "block": {
          const atk = (1 - e.target) as 0 | 1;
          const dir = facing(w, atk);
          const x = sceneX(w.f[e.target].x) - dir * 0.14;
          const y = HIT_HEIGHT[e.attack] * POSE;
          const blocked = e.type === "block";
          const power = blocked ? 0 : Math.min(1.2, e.damage / 14);
          this.vfx.impact(x, y, dir, power, this.colors[atk], e.attack, blocked);
          this.rig.addTrauma(blocked ? TRAUMA.block : TRAUMA[e.attack]);
          if (!blocked) this.rig.punch(PUNCH[e.attack]);
          break;
        }
        case "launch":
          this.rig.addTrauma(TRAUMA.launch);
          break;
        case "summon":
          this.rig.addTrauma(TRAUMA.summon);
          break;
        case "ko": {
          const f = w.f[e.target];
          this.vfx.ko(sceneX(f.x), 1.6, this.colors[1 - e.target]);
          this.rig.addTrauma(TRAUMA.ko);
          this.rig.punch(PUNCH.ko);
          break;
        }
      }
    }
  }

  // Draw one frame. `delta` is real seconds since the last frame.
  frame(delta: number, w: World) {
    this.frames++;
    for (const { side, patch } of this.testPatches.splice(0)) Object.assign(w.f[side], patch);
    resizeRenderer(this.renderer, this.rig.camera);
    const dt = Math.min(delta, 0.05);

    for (const i of [0, 1] as const) {
      const f = w.f[i];
      const model = this.fighters[i];
      model.setPose(arenaPose(w, i, this.setup.sides[i]), sceneX(f.x), facing(w, i), dt);
      // Special wind-up: charge glows in the leading hand (anticipation beat).
      const startup = MOVESET.special.startup;
      if (f.act === "special" && f.t < startup && w.phase !== "roundEnd") {
        model.group.updateMatrixWorld(true);
        this.vfx.charge(i, model.handPosition(this.tmp), f.t / startup, this.colors[i]);
      } else {
        this.vfx.charge(i, null, 0, this.colors[i]);
      }
    }

    // Projectiles: at most one per side.
    for (const side of [0, 1] as const) {
      const p = w.projectiles.find((q) => q.owner === side);
      this.vfx.projectile(side, p ? this.tmp.set(sceneX(p.x), PROJECTILE_Y, 0.3) : null, this.colors[side], dt);
    }

    this.syncAssists(w, dt);

    if (w.phase === "matchEnd" && w.winner !== null && !this.celebrated) {
      this.celebrated = true;
      this.vfx.victory(sceneX(w.f[w.winner].x), this.colors[w.winner]);
    }

    const a = sceneX(w.f[0].x);
    const b = sceneX(w.f[1].x);
    if (!this.snapped) {
      this.rig.snap(a, b);
      this.snapped = true;
    }
    this.rig.update(dt, a, b);
    this.stage.update(dt);
    this.vfx.update(dt);
    this.renderer.render(this.scene, this.rig.camera);
    if (import.meta.env.DEV) this.publishDiagnostics(w);
  }

  // Where a point `h` sprite units above engine x sits on the canvas, as
  // fractions from the left and from the bottom (for DOM labels and bubbles).
  project(x: number, h: number): { left: number; bottom: number } {
    this.projected.set(sceneX(x), h * POSE, 0).project(this.rig.camera);
    return { left: (this.projected.x + 1) / 2, bottom: (this.projected.y + 1) / 2 };
  }

  dispose() {
    this.motionQuery.removeEventListener("change", this.applyMotionPreference);
    for (const f of [...this.fighters, ...this.assists]) f.dispose();
    this.vfx.dispose();
    disposeObject3D(this.scene);
    disposeSharedFighterGeometry();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // a new match mounts a new canvas
    if (import.meta.env.DEV) window.__THREE_GAME_DIAGNOSTICS__ = window.__THREE_GAME_TEST_HOOKS__ = undefined;
  }

  private readonly applyMotionPreference = () => {
    const reduced = this.motionQuery.matches;
    this.rig.setReducedMotion(reduced);
    this.vfx.setReducedMotion(reduced);
    this.stage.setReducedMotion(reduced);
  };

  private syncAssists(w: World, dt: number) {
    let used = 0;
    for (const a of w.assists) {
      if (a.done || a.t < a.delay) continue;
      let model = this.assists[used];
      if (!model) {
        model = new FighterModel("haiku", "crimson", ASSIST_SIZE);
        this.assists.push(model);
        this.scene.add(model.group);
      }
      model.group.visible = true;
      model.group.position.z = 0.45; // dash in front of the duel
      const pose = Math.floor(a.t / 6) % 2 ? POSES.walkA : POSES.walkB;
      model.setPose(pose, sceneX(a.x), a.dir, dt);
      if (!this.seenAssists.has(a.id)) {
        this.seenAssists.add(a.id);
        this.vfx.puff(sceneX(a.x), FIGHTERS.haiku.color);
      }
      used++;
    }
    for (let i = used; i < this.assists.length; i++) this.assists[i].group.visible = false;
  }

  private publishDiagnostics(w: World) {
    const info = this.renderer.info;
    window.__THREE_GAME_DIAGNOSTICS__ = {
      frame: this.frames,
      engineFrame: w.frame,
      phase: w.phase,
      fighters: w.f.map((f) => ({ x: f.x, hp: f.hp, act: f.act })),
      vfxParticles: this.vfx.activeCount(),
      renderer: {
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      },
      canvas: {
        clientWidth: this.canvas.clientWidth,
        clientHeight: this.canvas.clientHeight,
        width: this.canvas.width,
        height: this.canvas.height,
      },
    };
  }
}

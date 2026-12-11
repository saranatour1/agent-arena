import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { FighterSprite, type Combatant } from "../FighterSprite";
import { facing, type World } from "../../game/rt/engine";
import { TAUNT_SHOW, type Brain } from "../../game/rt/brain";
import type { Fx } from "../../game/rt/fx";
import { arenaPose } from "../../game/rt/pose";
import { POSES } from "../../game/poses";
import type { StageId } from "../../game/stages";
import type { CostumeId } from "../../../convex/game/progress";
import { colorOf } from "../../game/looks";
import type { ArenaRenderer } from "../../game/three/ArenaRenderer";
import { Banners, type BannerItem } from "./Banner";

// World x (0–1000) → CSS left; sprites are offset so their body centre sits on x.
const atX = (x: number, offset: number) => `calc(${x / 10}% - ${offset}px * var(--s))`;

function webglAvailable(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext(); // only probing: free it now
    return Boolean(gl);
  } catch {
    return false;
  }
}

// The fight is drawn by a three.js scene (fighters, lights, shadows, effects)
// over the painted stage backdrop; text (damage, callouts, taunts, banners)
// stays in the DOM, pinned to the 3D positions it belongs to.
export function Arena({
  w,
  sides,
  costumes,
  brains,
  fx,
  banner,
  stage,
  arenaRef,
  stageRef,
}: {
  w: World;
  sides: Combatant[];
  costumes: [CostumeId, CostumeId]; // per side, for human fighters
  brains: (Brain | null)[];
  fx: Fx[];
  banner: { items: BannerItem[]; key: string; persistLast: boolean };
  stage: StageId;
  arenaRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<ArenaRenderer | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [webgl] = useState(webglAvailable);
  const [renderer, setRenderer] = useState<ArenaRenderer | null>(null);
  const [setup] = useState(() => ({ sides, costumes, stage }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !webgl) return;
    // three.js loads with the first fight, not with the menus.
    let r: ArenaRenderer | null = null;
    let cancelled = false;
    import("../../game/three/ArenaRenderer")
      .then(({ ArenaRenderer }) => {
        if (cancelled) return;
        r = new ArenaRenderer(canvas, setup);
        stageRef.current = r;
        setRenderer(r);
      })
      .catch(() => {}); // no context or chunk: the DOM fighters below take over
    return () => {
      cancelled = true;
      stageRef.current = null;
      setRenderer(null);
      r?.dispose();
    };
  }, [webgl, setup, stageRef]);

  // Pin a label to engine x, `h` sprite units above the floor.
  const place = (x: number, h: number): CSSProperties => {
    const p = renderer?.project(x, h);
    return p
      ? { left: `${p.left * 100}%`, bottom: `${p.bottom * 100}%` }
      : { left: `${x / 10}%`, bottom: `calc(24px + ${h}px * var(--s))` };
  };

  return (
    <div ref={arenaRef} className="arena relative w-full flex-1 overflow-hidden" style={{ minHeight: "calc(250px * var(--s) + 30px)" }}>
      {webgl && <canvas ref={canvasRef} aria-hidden className="absolute inset-0 h-full w-full" />}
      {!renderer && <FallbackFighters w={w} sides={sides} costumes={costumes} />}

      {brains.map((b, i) =>
        b && b.taunt && w.frame - b.tauntFrame < TAUNT_SHOW ? (
          <div
            key={`${i}-${b.tauntFrame}`}
            className="anim-pop absolute z-20 max-w-44 -translate-x-1/2 rounded-lg border-2 border-black bg-white px-2 py-1 text-center text-[11px] leading-snug text-black shadow-[3px_3px_0_#000]"
            style={place(w.f[i].x, 215)}
          >
            {b.taunt}
          </div>
        ) : null,
      )}

      {fx.map((e) =>
        e.kind === "dmg" ? (
          <span
            key={e.id}
            className="font-display anim-float text-outline-thin absolute z-30 -translate-x-1/2 text-3xl text-[#ffe14d] sm:text-5xl"
            style={place(e.x, 180)}
          >
            -{e.amount}
          </span>
        ) : (
          <p
            key={e.id}
            className="font-display fx-callout text-outline-thin absolute top-6 z-30 max-w-[60%] text-2xl tracking-wide sm:text-4xl"
            style={{ color: e.color, ...(e.side === 0 ? { left: "3%" } : { right: "3%", textAlign: "right" }) }}
          >
            {e.text}
          </p>
        ),
      )}
      <Banners items={banner.items} sequenceKey={banner.key} persistLast={banner.persistLast} />
    </div>
  );
}

// Without WebGL the fight still plays with the 2D sprites.
function FallbackFighters({ w, sides, costumes }: { w: World; sides: Combatant[]; costumes: [CostumeId, CostumeId] }) {
  return (
    <div className="absolute inset-0">
      {w.f.map((f, i) => {
        const face = facing(w, i as 0 | 1);
        return (
          <div key={i} className="absolute z-10" style={{ left: atX(f.x, face > 0 ? 85 : 95), bottom: 24 }}>
            <FighterSprite
              who={sides[i]}
              facing={face > 0 ? "right" : "left"}
              height={200}
              className="arena-sprite"
              pose={arenaPose(w, i as 0 | 1, sides[i])}
              costume={costumes[i]}
            />
          </div>
        );
      })}
      {w.assists
        .filter((a) => !a.done && a.t >= a.delay)
        .map((a) => (
          <div key={a.id} className="absolute z-20" style={{ left: atX(a.x, a.dir > 0 ? 53 : 59), bottom: 24 }}>
            <FighterSprite
              who="haiku"
              facing={a.dir > 0 ? "right" : "left"}
              height={124}
              style={{ width: "calc(112px * var(--s))", height: "calc(124px * var(--s))" }}
              pose={Math.floor(a.t / 6) % 2 ? POSES.walkA : POSES.walkB}
            />
          </div>
        ))}
      {w.projectiles.map((p) => (
        <div
          key={p.owner}
          aria-hidden
          className="absolute z-20 -translate-x-1/2 rounded-full"
          style={{
            left: `${p.x / 10}%`,
            bottom: "calc(24px + 112px * var(--s))",
            width: "calc(46px * var(--s))",
            height: "calc(46px * var(--s))",
            background: `radial-gradient(circle, #fff 0%, #fff3a0 25%, ${colorOf(sides[p.owner])} 60%, transparent 72%)`,
            boxShadow: `0 0 30px 12px ${colorOf(sides[p.owner])}`,
          }}
        />
      ))}
    </div>
  );
}

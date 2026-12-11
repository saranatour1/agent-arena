import * as THREE from "three";

// Renderer setup and sizing (threejs-gameplay-systems scaffold, core/Renderer).
// The canvas is transparent: the painted stage backdrop shows through, and the
// 3D layer adds the fighters, their shadows, lights and effects on top of it.

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    premultipliedAlpha: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

// Match the drawing buffer to the canvas' CSS size. Returns true when it changed.
export function resizeRenderer(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, maxDpr = 2): boolean {
  const canvas = renderer.domElement;
  const width = Math.max(1, Math.floor(canvas.clientWidth));
  const height = Math.max(1, Math.floor(canvas.clientHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  if (canvas.width === Math.floor(width * dpr) && canvas.height === Math.floor(height * dpr)) return false;
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  return true;
}


// Free every geometry, material and texture under `root`.
export function disposeObject3D(root: THREE.Object3D): void {
  const seen = new Set<object>();
  const once = (o: { dispose: () => void }) => {
    if (seen.has(o)) return;
    seen.add(o);
    o.dispose();
  };
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) once(mesh.geometry);
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of materials) {
      for (const v of Object.values(m as unknown as Record<string, unknown>)) {
        if (v && typeof v === "object" && (v as { isTexture?: boolean }).isTexture) once(v as THREE.Texture);
      }
      once(m);
    }
  });
}

// Seeded RNG (mulberry32): effects stay reproducible, never Math.random.
export function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

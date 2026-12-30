// Real-asset loading (CC0 Poly Haven sets + the three.js example Soldier.glb).
// Every loader resolves to null when a file is missing or fails to parse, so callers can keep
// their procedural fallback instead of showing a black frame.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

export const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

const gltfLoader = new GLTFLoader();
const cache = new Map<string, Promise<GLTF | null>>();

/** Load a glTF/GLB once; repeat calls share the same promise. */
export function loadGLTF(rel: string): Promise<GLTF | null> {
  let p = cache.get(rel);
  if (!p) {
    p = gltfLoader.loadAsync(ASSET_BASE + rel).catch((err: unknown) => {
      console.warn(`[assets] ${rel} unavailable, keeping procedural fallback`, err);
      return null;
    });
    cache.set(rel, p);
  }
  return p;
}

export const loadSoldier = (): Promise<GLTF | null> => loadGLTF('models/Soldier.glb');
export const loadProp = (slug: string): Promise<GLTF | null> => loadGLTF(`models/${slug}/${slug}.gltf`);

export async function loadHDRI(rel: string): Promise<THREE.DataTexture | null> {
  try {
    const tex = await new HDRLoader().loadAsync(ASSET_BASE + rel);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
  } catch (err) {
    console.warn(`[assets] ${rel} unavailable, no image-based reflections`, err);
    return null;
  }
}

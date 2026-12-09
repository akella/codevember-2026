import { DefaultLoadingManager } from "three/webgpu";

/**
 * Load tracking for the page's loader. Imported first by index.ts, so it is listening before any
 * module starts a texture (some do at import time). Every TextureLoader / GLTFLoader goes through
 * three's DefaultLoadingManager; the cloth bake is a plain fetch and is reported by hand.
 */
let done = 0;
let total = 0;
let waiters: (() => void)[] = [];
DefaultLoadingManager.onStart = (_u, d, t) => ((done = d), (total = t));
DefaultLoadingManager.onProgress = (_u, d, t) => ((done = d), (total = t), listener?.(progress()));
DefaultLoadingManager.onLoad = () => {
  done = total;
  waiters.forEach((w) => w());
  waiters = [];
};

let listener: ((f: number) => void) | null = null;
/** 0..1 of what has been asked for so far */
export const progress = () => (total ? done / total : 0);
export const onProgress = (f: (p: number) => void) => (listener = f);

/** resolves once nothing that has been requested is still loading */
export const whenIdle = () => new Promise<void>((r) => (done >= total ? r() : waiters.push(r)));

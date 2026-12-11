// Import hooks for the headless run: 'three' and its addons from Nakama's three (THREE_DIR); the authoring pipeline's GLTFLoader is the disk stub beside this file.
import { pathToFileURL } from 'node:url';
const T = pathToFileURL(process.env.THREE_DIR + '/').href;
export async function resolve(spec, ctx, next) {
  if (spec === 'three') return { url: T + 'build/three.module.js', shortCircuit: true };
  if (spec === 'three/addons/loaders/GLTFLoader.js') return { url: new URL('./gltfstub.mjs', import.meta.url).href, shortCircuit: true };
  if (spec.startsWith('three/addons/')) return { url: T + 'examples/jsm/' + spec.slice(13), shortCircuit: true };
  return next(spec, ctx);
}

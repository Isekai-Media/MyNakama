// A headless run of the authoring pipeline's own kit.js (KIT_DIR) on Nakama's imported companion files (DATA_DIR, the library folder): the fox on
// its tour (cycle.tour), the authoring pipeline's blending (sync, ease, seam), a fixed 1/60 s a frame, two full tours. Writes OUT: each clip change
// as [clip, frame], each tour step as [step, frame], and where the body ends [x, z, yaw]. The page's @course and @ball hooks are
// absent, so those steps end at once (kit.js tourStep: !C.tourHook). `face` is left out (it never changes the sequence).
// Run: KIT_DIR=… DATA_DIR=…/library THREE_DIR=…/packages/ui/node_modules/three OUT=…/darkfox-tour.golden.json node run.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
register(new URL('./hooks.mjs', import.meta.url).href);
const DATA = process.env.DATA_DIR + '/';
globalThis.fetch = async (url) => ({ json: async () => { const m = JSON.parse(readFileSync(DATA + url, 'utf8')); delete m.face; return m; } });
const THREE = await import('three');
const { loadCompanion } = await import(pathToFileURL(process.env.KIT_DIR + '/kit.js').href);
const C = await loadCompanion('ground-quadruped/fox', { scene: new THREE.Scene() });
C.animator.lab = { sync: true, ease: true, seam: true };
C.playClip(C.man.base);
C.tour.on = true;
const trail = [[C.animator.clipName, 0]], steps = [];
let lastStep = -2, loops = 0;
for (let f = 1; f <= 60 * 400; f++) {
  C.step(1 / 60);
  if (C.animator.clipName !== trail[trail.length - 1][0]) trail.push([C.animator.clipName, f]);
  if (C.tour.i !== lastStep) { if (C.tour.i === 0 && lastStep > 0) loops++; lastStep = C.tour.i; steps.push([C.tour.i, f]); }
  if (loops === 2) break;
}
const r = (v) => +v.toFixed(4);
writeFileSync(process.env.OUT, JSON.stringify({ trail, steps, at: [r(C.actor.x), r(C.actor.z), r(C.actor.yaw)] }));
console.log('changes', trail.length, 'steps', steps.length, 'last change at frame', trail[trail.length - 1][1]);

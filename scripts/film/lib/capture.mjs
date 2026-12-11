/**
 * The take: the OBS overlay route in headless Chromium at 1920x1080 (DPR 1), the governor on and nothing driven.
 * Frames come from the compositor's screencast: one per frame the page presented, stamped with its own swap time, then
 * sampled and held on the CFR grid (lib/sampler.mjs), so a pose the governor holds is held on film and nothing is
 * drawn for the camera. The director's events are the
 * page's own telemetry on the /avatar socket, read as it sends them. Time, timers and rAF are real; only the local
 * hour is pinned, by timezone.
 */
import { actionWhole, TAIL_MAX_S } from './whole.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { STAGE } from './args.mjs';
import { TickSampler } from './sampler.mjs';
import { libraryAssetLine } from './assets.mjs';

const READY_TIMEOUT_MS = 120_000;
const PRESENCE_EVERY_MS = 20_000;
const JPEG_QUALITY = 92;
const ALIVE = /^companion '.+' alive on/;
const WORLD = /^stage world: /;
const GPU_ARGS = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'];

/** The preview bridge's channel (packages/ui/src/lib/previewBridge.ts): the overlay as the studio's preview acts on it. */
const PREVIEW_CHANNEL = 'nakama:preview';
const FRAME_ID = 'stage';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The chain's page: the overlay in a full-size frame, as the Companion Studio holds its preview (the bridge answers
 *  only its parent window). Transparent, as the OBS source is. It declares the overlay's own `color-scheme: dark`:
 *  Chromium paints a frame opaque (rgb 18,18,18) when its document's scheme differs from its embedder's (CH-F2). */
export function framedPage(url) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>:root{color-scheme:dark}html,body{margin:0;padding:0;overflow:hidden;background:transparent}iframe{display:block;border:0;width:${STAGE.width}px;height:${STAGE.height}px;background:transparent}</style></head><body><iframe id="${FRAME_ID}" src="${url.replace(/"/g, '&quot;')}" allow="autoplay"></iframe></body></html>`;
}

/**
 * The world's debug outlines (the face-cam stage): every obstacle whose `screen.debugOutline` is true, drawn at
 * its declared `screen.rectPx` scaled from `screen.canvasPx` to the film's stage, over everything. A film or proof draws
 * it on its own page: never the overlay's code, so never a live source. Null: nothing to outline.
 */
export function outlineLayer(world, stage) {
  const boxes = (world?.obstacles ?? []).filter((o) => o?.screen?.debugOutline === true && o.screen.rectPx && Array.isArray(o.screen.canvasPx));
  if (!boxes.length) return null;
  const px = (v) => `${Math.round(v * 100) / 100}px`;
  return boxes.map((o, i) => {
    const kx = stage.width / o.screen.canvasPx[0], ky = stage.height / o.screen.canvasPx[1], r = o.screen.rectPx;
    return `#film-outline-${i}{position:fixed;left:${px(r.x[0] * kx)};top:${px(r.y[0] * ky)};width:${px((r.x[1] - r.x[0]) * kx)};height:${px((r.y[1] - r.y[0]) * ky)};box-sizing:border-box;border:3px dashed rgba(255,64,200,0.9);pointer-events:none;z-index:2147483647}`;
  }).join('\n');
}

/** The preview's spot request (contract C7, lib/previewBridge.ts): go to a spot (or a surface) and settle there. */
/** The studio's directed flight as usePreviewBridge sends it (`z`, the depth, only when asked). Pure. */
export function flyMessage({ x, height, z }) {
  return { channel: PREVIEW_CHANNEL, op: 'fly', x, height, ...(z === undefined ? {} : { z }) };
}

export function spotMessage({ spot, settle }) {
  return { channel: PREVIEW_CHANNEL, op: 'spot', spot, ...(settle ? { settle } : {}) };
}
const nowWall = () => Date.now() / 1000;

async function gpuOf(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
    });
  } finally { await page.close(); }
}

/**
 * seconds: the clip; maxSeconds: the take (a hunt runs longer, and `enough(raw, startWall, elapsed)` may stop it early).
 * framed: the overlay in a frame (the chain: the studio's preview bridge answers its parent only); drive: called each
 * second of the take with { raw, startWall, elapsed, send(clip), spot({ spot, settle }) } (a preview pick, a spot
 * request); true ends the take.
 */
export async function takeClip({ playwright, url, outline = null, timezone, seconds, maxSeconds = seconds, fps, enough = null, drive = null, framed = false, warmup, framesDir, onActive, log = () => {}, wholeAction = actionWhole, tailMax = TAIL_MAX_S }) {
  const browser = await playwright.chromium.launch({ channel: 'chromium', headless: true, args: GPU_ARGS });
  const raw = [];
  const pageErrors = [];
  const writes = [];
  let pre = null;
  let lastWall = -Infinity;
  let n = 0;
  let sampler = null;
  let endWall = Infinity;
  let presence = null;
  const store = (data) => {
    const file = `f${String(n++).padStart(6, '0')}.jpg`;
    writes.push(writeFile(join(framesDir, file), Buffer.from(data, 'base64')));
    return file;
  };
  try {
    const gpu = await gpuOf(browser);
    const context = await browser.newContext({ viewport: { width: STAGE.width, height: STAGE.height }, deviceScaleFactor: 1, timezoneId: timezone });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push({ wall: nowWall(), msg: String(e?.message ?? e) }));
    // The library assets the page asks for (lib/assets.mjs): a blink that does not show says whether its atlases came.
    page.on('requestfinished', (req) => { void req.response().then((res) => { const msg = libraryAssetLine(req.url(), res?.status() ?? 0); if (msg) raw.push({ wall: nowWall(), level: 'info', msg }); }).catch(() => {}); });
    page.on('requestfailed', (req) => { const msg = libraryAssetLine(req.url(), req.failure()?.errorText ?? 'unknown'); if (msg) raw.push({ wall: nowWall(), level: 'info', msg }); });
    page.on('websocket', (ws) => {
      if (!/\/avatar\?/.test(ws.url())) return;
      ws.on('framesent', ({ payload }) => {
        const wall = nowWall();
        try {
          const m = JSON.parse(String(payload));
          if (m.evt === 'log') raw.push({ wall, level: m.level, msg: String(m.msg) });
          else if (m.evt === 'error') raw.push({ wall, level: 'error', msg: `error: ${JSON.stringify(m.detail)}` });
        } catch { /* not telemetry */ }
      });
    });
    const cdp = await context.newCDPSession(page);
    // The page is transparent (OBS composites it over the game); the film puts it over black.
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 1 } });
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      const wall = typeof metadata?.timestamp === 'number' ? metadata.timestamp : nowWall();
      if (wall < lastWall || wall >= endWall) return; // a late frame never rewrites what the grid already showed
      lastWall = wall;
      if (sampler) sampler.push(wall, data);
      else pre = { data, wall };
    });

    if (framed) {
      // The frame's page on the overlay's own origin (a cheap same-origin document first): a frame under a foreign
      // parent is third-party, and its storage is denied (the overlay reads localStorage at start).
      await page.goto(`${new URL(url).origin}/api/health`, { waitUntil: 'load' });
      await page.setContent(framedPage(url), { waitUntil: 'load' });
    } else await page.goto(url, { waitUntil: 'load' });
    // The world's debug outlines on the film's own page (outlineLayer): one element each, over the overlay.
    if (outline) {
      await page.addStyleTag({ content: outline });
      const n = (outline.match(/#film-outline-/g) ?? []).length;
      await page.evaluate((count) => { for (let i = 0; i < count; i++) { const d = document.createElement('div'); d.id = `film-outline-${i}`; document.body.appendChild(d); } }, n);
    }
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: JPEG_QUALITY, maxWidth: STAGE.width, maxHeight: STAGE.height, everyNthFrame: 1 });
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!(raw.some((r) => ALIVE.test(r.msg)) && raw.some((r) => WORLD.test(r.msg)))) {
      if (Date.now() > deadline) throw new Error(`the overlay never showed its companion in a world within ${READY_TIMEOUT_MS / 1000} s; last lines: ${raw.slice(-5).map((r) => r.msg).join(' | ') || 'none'}; page errors: ${pageErrors.map((e) => e.msg).join(' | ') || 'none'}`);
      await sleep(250);
    }
    log(`the companion is on stage; warming up ${warmup} s`);
    await onActive();
    presence = setInterval(() => { onActive().catch(() => {}); }, PRESENCE_EVERY_MS);
    await sleep(warmup * 1000);

    const startWall = nowWall();
    sampler = new TickSampler(startWall, fps, store);
    // The frame on screen at t=0 opens the take (nothing may present for a while when nothing moves).
    if (pre) sampler.push(pre.wall, pre.data);
    log(`filming ${maxSeconds > seconds ? `up to ${maxSeconds} s (until a ${seconds} s window holds every kind)` : `${seconds} s`}`);
    let takeSeconds = maxSeconds;
    const send = (clip) => page.evaluate(([id, channel, c]) => document.getElementById(id)?.contentWindow?.postMessage({ channel, op: 'play', clip: c }, '*'), [FRAME_ID, PREVIEW_CHANNEL, clip]);
    const spot = (req) => page.evaluate(([id, msg]) => document.getElementById(id)?.contentWindow?.postMessage(msg, '*'), [FRAME_ID, spotMessage(req)]);
    // The studio's Lighting hour (the studio-controls proof), as usePreviewBridge sends it.
    // The studio's directed flight (the bridge's op:'fly'), as usePreviewBridge sends it.
    const fly = (req) => page.evaluate(([id, msg]) => document.getElementById(id)?.contentWindow?.postMessage(msg, '*'), [FRAME_ID, flyMessage(req)]);
    const hour = (h) => page.evaluate(([id, channel, value]) => document.getElementById(id)?.contentWindow?.postMessage({ channel, op: 'hour', hour: value }, '*'), [FRAME_ID, PREVIEW_CHANNEL, h]);
    // Row 10: once the take may stop (its seconds, a hunt's coverage, a driver's done), it runs on until the
    // action playing then is whole (a loop plays), at most tailMax seconds more.
    let stopAt = null;
    for (let elapsed = 1; elapsed <= maxSeconds + tailMax; elapsed++) {
      await sleep(Math.max(0, startWall + elapsed - nowWall()) * 1000);
      if (stopAt === null) {
        if (elapsed >= maxSeconds) stopAt = elapsed;
        else if (elapsed >= seconds && enough?.(raw, startWall, elapsed)) stopAt = elapsed;
        else if (drive && await drive({ raw, startWall, elapsed, send, spot, hour, fly })) stopAt = elapsed;
      }
      if (stopAt === null) continue;
      const whole = !wholeAction || wholeAction(raw, startWall, elapsed);
      if (whole || elapsed >= stopAt + tailMax) {
        if (elapsed > stopAt) log(`row 10: ran ${elapsed - stopAt} s past the planned end${whole ? ' to finish its last action' : `, and its last action is still cut (the ${tailMax} s cap)`}`);
        takeSeconds = elapsed;
        break;
      }
    }
    endWall = startWall + takeSeconds;
    await sleep(250); // the last frames in flight
    await cdp.send('Page.stopScreencast').catch(() => {});
    sampler.finish(endWall);
    await Promise.all(writes);
    const visibility = await page.evaluate(() => document.visibilityState).catch(() => null);
    return { sampler, raw, pageErrors, startWall, takeSeconds, gpu, visibility };
  } finally {
    if (presence) clearInterval(presence);
    await browser.close().catch(() => {});
  }
}

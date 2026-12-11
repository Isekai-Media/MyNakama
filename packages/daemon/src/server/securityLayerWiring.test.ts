/** The security layer's composition in the daemon's root (the security layer, "the layer composed"). A source pin,
 *  as `knowledgeWiring.test.ts` is: index.ts has no boot harness. ONE `composeSecurityLayer(settingsStore)` is made and
 *  that same value reaches the Streamer.bot client, the chat dispatcher and the server (the mic and Settings → Safety);
 *  no door builds its own log or reads the config another way. The doors' behaviour is `securityLayerComposed.test.ts`. */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const index = src('../index.ts');
const http = src('./http.ts');
const count = (text: string, needle: string) => text.split(needle).length - 1;

it('index.ts makes the layer once and hands the same value to every door', () => {
  expect(count(index, 'composeSecurityLayer(')).toBe(1);
  expect(index).toContain('const securityLayer = composeSecurityLayer(settingsStore);');
  expect(count(index, 'security: securityLayer,')).toBe(2); // new SbClient, new ChatDispatcher
  expect(index).toMatch(/new SbClient\(\{[\s\S]*?security: securityLayer,[\s\S]*?\}\);/);
  expect(index).toMatch(/new ChatDispatcher\(\{[\s\S]*?security: securityLayer,[\s\S]*?\}\);/);
  expect(index).toMatch(/buildServer\(\{[\s\S]*?\n {4}securityLayer,\n/);
  expect(index).not.toContain('new SecurityLayerLog(');
});

it('http.ts mounts Settings → Safety on the composed log and gives the mic the same log and getter', () => {
  expect(http).toContain('await securityRoutes(app, { settings: opts.settings, ...(opts.securityLayer ? { log: opts.securityLayer.log } : {}) });');
  expect(http).toContain('securityLayer: micSecurityLayer(opts.settings, opts.cliPool, opts.securityLayer),');
  expect(http).not.toContain('new SecurityLayerLog(');
});

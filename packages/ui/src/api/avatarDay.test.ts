/**
 * The round trip, renderer side: the lines the daemon puts on /avatar for the companion's day arrive
 * as the shape the engine reads. The engine's own `handleCommand` routes them (run with a stand-in
 * renderer, so no WebGL), and its own `validateScript` accepts the script.
 */
import { expect, it, vi } from 'vitest';
import { ScriptChannel } from '../../../daemon/src/brain/agents/scriptChannel.ts';
import { PresenceSignal } from '../../../daemon/src/brain/agents/presence.ts';
import { stretchScript } from '../../../daemon/src/brain/agents/focus.ts';
import { validateScript } from '../avatar/director/script.ts';
import { AvatarRenderer } from '../avatar/renderer/renderer.ts';
import type { AvatarCommand } from './avatar.ts';

/** What arrives on the socket: the daemon's JSON line, parsed as the app's command union. */
async function overTheWire(): Promise<AvatarCommand[]> {
  const lines: string[] = [];
  const channel = new ScriptChannel({ store: { save: async () => undefined }, send: (cmd) => lines.push(JSON.stringify(cmd)) });
  await channel.save(stretchScript(new Date(2026, 9, 16, 11, 0)));
  lines.push(JSON.stringify(new PresenceSignal().sample(0, 1000, 'editor')));
  return lines.map((l) => JSON.parse(l) as AvatarCommand);
}

it('the script and presence are commands of the app union, with the fields the engine reads', async () => {
  const [script, presence] = await overTheWire();
  expect(script!.cmd).toBe('behaviourScript');
  expect(presence).toEqual({ v: 1, cmd: 'presence', active: true, foreground: { kind: 'editor' } });
  if (script!.cmd === 'behaviourScript') expect(validateScript(script!.script)).toEqual([]);
});

it("the engine's handleCommand plays the script and notes the presence", async () => {
  const [script, presence] = await overTheWire();
  const stand = { wakeFrames: vi.fn(), playScript: vi.fn(), noteInput: vi.fn() };
  AvatarRenderer.prototype.handleCommand.call(stand as unknown as AvatarRenderer, script!);
  AvatarRenderer.prototype.handleCommand.call(stand as unknown as AvatarRenderer, presence!);
  expect(stand.playScript).toHaveBeenCalledWith((script as { script: unknown }).script);
  expect(stand.noteInput).toHaveBeenCalledTimes(1);
});

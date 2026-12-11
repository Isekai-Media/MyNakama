import { describe, expect, it } from 'vitest';
import { AvatarHub } from './hub.js';
import { AvatarChannel } from './avatarChannel.js';
import { EventBus } from '../core/eventBus.js';

function rig() {
  const hub = new AvatarHub({ bus: new EventBus() });
  const channel = new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) });
  hub.attachChannel(channel);
  const sent: Array<{ cmd: string; state?: string | null; sayId?: string }> = [];
  const conn = hub.addClient((m) => sent.push(JSON.parse(m)), 'studio');
  return { hub, channel, sent, conn };
}

const tasks = (sent: Array<{ cmd: string; state?: string | null }>) => sent.filter((c) => c.cmd === 'task');

describe('presenting covers working until sayDone', () => {
  it('sayDone returns to working when the brain is still working', () => {
    const { hub, channel, sent, conn } = rig();
    try {
      hub.send({ v: 1, cmd: 'task', state: 'working' });
      hub.send({ v: 1, cmd: 'task', state: 'presenting' });
      hub.send({ v: 1, cmd: 'say', text: 'Here is the answer.' }, { source: 'chat' });
      // A working that arrives during the line is kept, not shown.
      const shown = tasks(sent).length;
      hub.send({ v: 1, cmd: 'task', state: 'working' });
      expect(tasks(sent)).toHaveLength(shown);
      const say = sent.find((c) => c.cmd === 'say');
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: say!.sayId }), conn);
      expect(tasks(sent).at(-1)).toMatchObject({ cmd: 'task', state: 'working' });
    } finally { channel.dispose(); }
  });

  it('sayDone clears when the brain has stopped working', () => {
    const { hub, channel, sent, conn } = rig();
    try {
      hub.send({ v: 1, cmd: 'task', state: 'working' });
      hub.send({ v: 1, cmd: 'task', state: null });
      hub.send({ v: 1, cmd: 'task', state: 'presenting' });
      hub.send({ v: 1, cmd: 'say', text: 'Here is the answer.' }, { source: 'chat' });
      const say = sent.find((c) => c.cmd === 'say');
      const before = tasks(sent).length;
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: say!.sayId }), conn);
      expect(tasks(sent).length).toBe(before + 1);
      expect(tasks(sent).at(-1)).toMatchObject({ cmd: 'task', state: null });
    } finally { channel.dispose(); }
  });

  it('a line still queued keeps presenting until the last sayDone', () => {
    const { hub, channel, sent, conn } = rig();
    try {
      hub.send({ v: 1, cmd: 'task', state: 'working' });
      hub.send({ v: 1, cmd: 'task', state: 'presenting' });
      hub.send({ v: 1, cmd: 'say', text: 'First line.' }, { source: 'chat' });
      hub.send({ v: 1, cmd: 'say', text: 'Second line.' }, { source: 'chat' });
      const firstId = sent.find((c) => c.cmd === 'say')!.sayId;
      const before = tasks(sent).length;
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: firstId }), conn);
      expect(tasks(sent)).toHaveLength(before);
      const secondId = sent.filter((c) => c.cmd === 'say').at(-1)!.sayId;
      expect(secondId).not.toBe(firstId);
      hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: secondId }), conn);
      expect(tasks(sent).at(-1)).toMatchObject({ cmd: 'task', state: 'working' });
    } finally { channel.dispose(); }
  });
});

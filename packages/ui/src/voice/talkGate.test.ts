import { expect, it } from 'vitest';
import { talkPersona } from './talkGate.ts';
it('uses the shared runtime selection instead of a stale lazy conversation role', () => {
  const personas = [{ id: 'old', avatar: { enabled: true } }, { id: 'new', avatar: { enabled: true } }];
  const clis = [{ personaId: 'old', role: 'main', state: 'stopped' }, { personaId: 'new', role: 'main', state: 'running' }, { personaId: 'old', role: 'conversation', state: 'running' }];
  expect(talkPersona(clis as any, personas as any)?.persona.id).toBe('new');
});
it('does not invent a running companion on a fresh boot with every persona off', () => {
  expect(talkPersona([{ role: 'conversation', personaId: '—', state: 'idle' }] as any, [{ id: 'proof' }] as any)).toBeUndefined();
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activePersona, defaultPersonaId, personasWithCreatedAt } from './activePersona.js';
import type { PersonaConfig } from './types.js';

const module = (id: string, state: string, avatar = false) => ({
  state, persona: { id, avatar: { enabled: avatar } } as PersonaConfig,
});

it.each(['running', 'spawning'])('selects the %s persona after a swap despite the stopped avatar', (state) => {
  const old = module('old', 'stopped', true);
  const current = module('current', state);
  expect(activePersona([old, current])).toBe(current.persona);
  current.state = 'stopped';
  old.state = state;
  expect(activePersona([old, current])).toBe(old.persona);
});

it('falls back to the avatar, then the first module, and handles an empty runtime', () => {
  const first = module('first', 'error');
  const avatar = module('avatar', 'stopped', true);
  expect(activePersona([first, avatar])).toBe(avatar.persona);
  avatar.persona.avatar.enabled = false;
  expect(activePersona([first, avatar])).toBe(first.persona);
  expect(activePersona([])).toBeUndefined();
});

describe('the default persona', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-a2-default-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  const made = async (id: string) => { await mkdir(join(dir, id)); await new Promise((r) => setTimeout(r, 20)); };

  it('stored while it exists, else the active one, else the first created by its folder', async () => {
    await made('older');
    await made('newer');
    const personas = [{ id: 'newer' }, { id: 'older' }];
    expect(await defaultPersonaId({ stored: 'newer', personas, personasDir: dir, active: 'older' })).toBe('newer');
    expect(await defaultPersonaId({ stored: 'gone', personas, personasDir: dir, active: 'newer' })).toBe('newer');
    expect(await defaultPersonaId({ stored: null, personas, personasDir: dir, active: null })).toBe('older');
    expect(await defaultPersonaId({ stored: null, personas: [], personasDir: dir })).toBeNull();
  });

  it('a persona whose folder cannot be read sorts after one that can', async () => {
    await made('real');
    const withTimes = await personasWithCreatedAt([{ id: 'ghost' }, { id: 'real' }], dir);
    expect(withTimes[0]).toEqual({ id: 'ghost' });
    expect(withTimes[1]?.createdAt).toMatch(/^\d{4}-/);
    expect(await defaultPersonaId({ stored: null, personas: [{ id: 'ghost' }, { id: 'real' }], personasDir: dir })).toBe('real');
  });
});

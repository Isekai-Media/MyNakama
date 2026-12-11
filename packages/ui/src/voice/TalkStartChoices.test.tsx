/** The Talk bar's Start choices name each persona the way every other row does: the name the user gave it. */
import { expect, it, vi } from 'vitest';
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: (value: unknown) => [value, vi.fn()], useEffect: () => {} }));
vi.mock('../store/personas.ts', () => ({ usePersonas: () => ({
  order: ['wren'], byId: { wren: { id: 'wren', name: 'Wren Ashdown', displayName: 'DragyBot' } }, refresh: vi.fn(),
}) }));
vi.mock('../api/persona-runtime.ts', () => ({ startPersona: vi.fn() }));
import { TalkStartChoices } from './TalkStartChoices.tsx';
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';

it('a renamed persona is offered as Start with the name it was given, not its old internal name or its id', () => {
  for (const props of [{}, { personaId: 'wren' }]) {
    const shown = text(TalkStartChoices(props));
    expect(shown).toContain('Start DragyBot');
    expect(shown).not.toMatch(/Wren|wren/);
  }
});

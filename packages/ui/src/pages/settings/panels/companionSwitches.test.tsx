import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: null as any, profile: 'desktop' as any, save: vi.fn() }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save }) }));
vi.mock('../../../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile }) }));
import { COMPANION_SWITCHES, CompanionSwitches } from './companionSwitches.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const switches = () => elements(CompanionSwitches()).filter((n) => n.props?.role === 'switch');
const byLabel = (label: string) => switches().find((n) => n.props['aria-label'] === label)!;

beforeEach(() => { h.save.mockReset(); h.profile = 'desktop'; h.snapshot = { settings: { companion: {} } }; });

describe('Settings → More → Companion switches', () => {
  it('lists the stretch, good-morning, bedtime and gaming switches, each with one plain sentence; no seasons switch (V1 library cut)', () => {
    expect(COMPANION_SWITCHES.map((s) => s.label)).toEqual(['Remind me to stretch', 'Say good morning', 'Go to sleep in quiet hours', 'Quiet while I game']);
    for (const s of COMPANION_SWITCHES) {
      expect(s.sentence.split(/[.!?](\s|$)/).filter((x) => x && x.trim())).toHaveLength(1);
      expect(elements(CompanionSwitches()).some((n) => text(n) === s.sentence)).toBe(true);
    }
    expect(COMPANION_SWITCHES[1]!.sentence).toMatch(/name/);
    expect(COMPANION_SWITCHES[1]!.sentence).toMatch(/hour or two/); // the welcome back rides this switch
    expect(COMPANION_SWITCHES[2]!.sentence).toMatch(/quiet hours/);
    expect(COMPANION_SWITCHES[2]!.sentence).toMatch(/good night/);
    expect(COMPANION_SWITCHES[3]!.sentence).toMatch(/game/);
    expect(COMPANION_SWITCHES[3]!.sentence).toMatch(/chat/);
    expect(COMPANION_SWITCHES.some((s) => /season/i.test(s.label + s.sentence))).toBe(false);
  });

  it('unset: good morning is on at a desk and off on a stream; bedtime is on', () => {
    expect(byLabel('Say good morning').props['aria-checked']).toBe(true);
    expect(byLabel('Go to sleep in quiet hours').props['aria-checked']).toBe(true);
    h.profile = 'streamer';
    expect(byLabel('Say good morning').props['aria-checked']).toBe(false);
    expect(byLabel('Go to sleep in quiet hours').props['aria-checked']).toBe(true);
    expect(byLabel('Quiet while I game').props['aria-checked']).toBe(true); // on by default, on a stream too
  });

  it('a set value wins, and a click saves the choice under its own field', () => {
    h.snapshot = { settings: { companion: { goodMorning: false, bedtime: false } } };
    expect(byLabel('Say good morning').props['aria-checked']).toBe(false);
    byLabel('Say good morning').props.onClick();
    expect(h.save).toHaveBeenCalledWith({ companion: { goodMorning: true } });
    byLabel('Go to sleep in quiet hours').props.onClick();
    expect(h.save).toHaveBeenCalledWith({ companion: { bedtime: true } });
  });
});

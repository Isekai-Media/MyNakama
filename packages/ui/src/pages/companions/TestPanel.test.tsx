/** The stream event buttons, now a collapsible section in the Movements tab: silent test alerts by default (S1), the
 *  speak switch and the voice handed down from the studio (so a trip to the Voice tab keeps them), Roll and Flip (M1).
 *  The engine line (R1) stays under the canvas: CompanionStudio.test pins it there. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ alert: vi.fn(), maneuver: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()],
}));
vi.mock('../../api/avatar.ts', () => ({ postAvatarAlert: h.alert, postAvatarManeuver: h.maneuver }));
import { TestPanel } from './TestPanel.tsx';
import { TestControls } from './TestControls.tsx';
import { EngineReadout } from './EngineReadout.tsx';
import { Collapsible } from '@nakama/kit';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { TEST_ALERTS, TEST_MANEUVERS, TEST_VIEWER } from './alerts.ts';
import { NOTHING } from '../../lib/previewBridge.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

const bridge = (over: Partial<PreviewBridge> = {}) => ({ reaction: null, state: null, can: NOTHING, ...over }) as unknown as PreviewBridge;
type PanelProps = Parameters<typeof TestPanel>[0];
const panel = (over: Partial<PanelProps> = {}) => TestPanel({ bridge: bridge(), speak: false, onSpeak: () => undefined, ...over }) as ReactElement<any>;
const kids = (p: ReactElement<any>) => ([] as ReactElement<any>[]).concat(p.props.children).filter(Boolean);
const controls = (p: ReactElement<any>) => kids(p).find((k) => k.type === TestControls) as ReactElement<Parameters<typeof TestControls>[0]>;

beforeEach(() => { h.alert.mockReset().mockResolvedValue(undefined); h.maneuver.mockReset().mockResolvedValue(undefined); });

it('is ONE collapsible section, Stream events, holding the test controls only (the event reactions are in the persona editor), and no engine line', () => {
  const p = panel();
  expect(p.type).toBe(Collapsible);
  expect(p.props.title).toBe(STUDIO_COPY.streamEvents);
  expect(kids(p).map((k) => k.type)).toEqual([TestControls]);
  expect(kids(p).some((k) => k.type === EngineReadout)).toBe(false);
});

it('S1: a test alert goes out silent unless the switch handed down is on, and the switch hands its change up', () => {
  const onSpeak = vi.fn();
  const silent = controls(panel({ onSpeak }));
  expect(silent.props.speak).toBe(false);
  silent.props.onPress(TEST_ALERTS.find((a) => a.kind === 'raid')!);
  expect(h.alert).toHaveBeenCalledWith('raid', { user: TEST_VIEWER, params: { viewers: 42 }, speak: false });
  silent.props.onSpeak(true);
  expect(onSpeak).toHaveBeenCalledWith(true);
  controls(panel({ speak: true })).props.onPress(TEST_ALERTS.find((a) => a.kind === 'raid')!);
  expect(h.alert.mock.calls[1]![1].speak).toBe(true);
});

it('the voice picked on the Voice tab rides a spoken test alert', () => {
  const voice = { voiceId: 'azelma' } as unknown as NonNullable<PanelProps['voice']>;
  controls(panel({ speak: true, voice })).props.onPress(TEST_ALERTS.find((a) => a.kind === 'raid')!);
  expect(JSON.stringify(h.alert.mock.calls[0]![1])).toContain('azelma');
});

it('M1: Roll and Flip post their clip to the daemon', () => {
  const c = controls(panel());
  for (const m of TEST_MANEUVERS) c.props.onManeuver(m);
  expect(h.maneuver.mock.calls.map((call) => call[0])).toEqual(['fly_roll', 'fly_flip']);
});

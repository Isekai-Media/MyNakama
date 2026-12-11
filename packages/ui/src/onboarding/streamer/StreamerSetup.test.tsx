/** The setup's three steps: Continue finishes a step, Skip leaves it for later, the last one leaves. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ index: 0, setIndex: vi.fn(), patch: vi.fn(), leave: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: () => [h.index, h.setIndex] }));
vi.mock('../../store/streamerSetup.ts', () => ({ useStreamerSetup: (pick: (s: any) => unknown) => pick({ patch: h.patch, leave: h.leave }) }));
vi.mock('./StageStep.tsx', () => ({ StageStep: function StageStep() { return null; } }));
vi.mock('./ObsStep.tsx', () => ({ ObsStep: function ObsStep() { return null; } }));
vi.mock('./ChatStep.tsx', () => ({ ChatStep: function ChatStep() { return null; } }));
import { KNOWLEDGE_MENTION, KNOWLEDGE_SETTINGS_PATH, StreamerSetup } from './StreamerSetup.tsx';
import { Link } from 'react-router-dom';
import { StageStep } from './StageStep.tsx';
import { ChatStep } from './ChatStep.tsx';

function find(node: any, type: unknown): any {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, type);
      if (f) return f;
    }
    return null;
  }
  if (node.type === type) return node;
  return find(node.props?.children, type);
}

beforeEach(() => {
  h.index = 0;
  h.setIndex.mockReset();
  h.patch.mockReset().mockResolvedValue(undefined);
  h.leave.mockReset().mockResolvedValue(undefined);
});

it('step 1 is where it stands; finishing it is saved and moves on', async () => {
  const step = find(StreamerSetup(), StageStep);
  expect(step).toBeTruthy();
  await step.props.onNext(true);
  expect(h.patch).toHaveBeenCalledWith({ finished: 'stage' });
  expect(h.setIndex).toHaveBeenCalledWith(1);
});

it('a skipped step is not saved as done, and still moves on', async () => {
  await find(StreamerSetup(), StageStep).props.onNext(false);
  expect(h.patch).not.toHaveBeenCalled();
  expect(h.setIndex).toHaveBeenCalledWith(1);
});

it('the last step leaves the setup, finished or not', async () => {
  h.index = 2;
  await find(StreamerSetup(), ChatStep).props.onNext(true);
  expect(h.patch).toHaveBeenCalledWith({ finished: 'chat' });
  expect(h.leave).toHaveBeenCalled();
});

it('"Finish later" leaves at any step', async () => {
  const later = find(StreamerSetup(), 'button');
  expect(String(later.props.children)).toMatch(/later/i);
  await later.props.onClick();
  expect(h.leave).toHaveBeenCalled();
});

it('one plain line says the second brain is a folder the streamer owns, linking to the Knowledge folder settings (leaving the setup first)', () => {
  const tree = StreamerSetup();
  expect(JSON.stringify(tree)).toContain(KNOWLEDGE_MENTION);
  expect(KNOWLEDGE_MENTION).toBe("Your companion's second brain is a folder you own.");
  const link = find(tree, Link);
  expect(link.props.to).toBe(KNOWLEDGE_SETTINGS_PATH);
  expect(KNOWLEDGE_SETTINGS_PATH).toBe('/settings/more/knowledge');
  link.props.onClick();
  expect(h.leave).toHaveBeenCalledOnce();
});


/**
 * A desktop line goes to the reply film. The cloud's 45 second safety is not armed for it,
 * and the crown is read only on a check that would draw.
 */
import { expect, it, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import { ReplyHold } from './replyHold.ts';

it('a desktop line goes to the panel and does not arm a renderer timer', () => {
  const onReplyLine = vi.fn();
  const self = {
    opts: { callbacks: { onReplyLine } },
    thinkBubble: null as unknown,
    thinkText: null as string | null,
    thinkFadeOutAt: 0,
    thinkSafetyAt: 0,
    lastReplyCrown: { x: 4, y: 5 } as { x: number; y: number } | null,
    dropThinkSprite: vi.fn(),
    replyHold: new ReplyHold(), // no reply is held: a line goes to the panel as it always has
    clearReplyHoldTimer: vi.fn(),
  };
  AvatarRenderer.prototype.setThinking.call(self as never, true, 'hello there');
  expect(onReplyLine).toHaveBeenCalledWith('hello there');
  expect(self.dropThinkSprite).toHaveBeenCalledTimes(1);
  expect(self.thinkText).toBe('hello there');
  expect(self.lastReplyCrown).toBeNull();
  expect(self.thinkBubble).toBeNull();
});

it('the crown is told only when this check would draw, and only when it moved a whole pixel', () => {
  const onReplyPlace = vi.fn();
  const talk = vi.fn(() => ({ x: 10.2, y: 20.8, onStage: true }));
  const self = {
    opts: { callbacks: { onReplyPlace } },
    thinkText: 'hello' as string | null,
    thinkBubble: null as unknown,
    lastReplyCrown: null as { x: number; y: number } | null,
    stageHost: { needsDraw: () => true, talkAnchor: talk },
  };
  const note = (AvatarRenderer.prototype as unknown as { noteReplyCrown(this: unknown): void }).noteReplyCrown.bind(self);
  note();
  expect(talk).toHaveBeenCalledTimes(1);
  expect(onReplyPlace).toHaveBeenCalledWith({ x: 10.2, y: 20.8 });
  note();
  expect(talk).toHaveBeenCalledTimes(2);
  expect(onReplyPlace).toHaveBeenCalledTimes(1);

  self.stageHost.needsDraw = () => false;
  self.lastReplyCrown = null;
  note();
  expect(talk).toHaveBeenCalledTimes(2);
  expect(onReplyPlace).toHaveBeenCalledTimes(1);

  self.thinkBubble = {};
  self.stageHost.needsDraw = () => true;
  note();
  expect(talk).toHaveBeenCalledTimes(2);
  expect(onReplyPlace).toHaveBeenCalledTimes(1);
});

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CompanionPrefsCommand } from '../../avatar/channelMessage.ts';
import { NoteMarkdown } from '../notebook/NoteMarkdown.tsx';
import {
  REPLY_PANEL_DARKNESS,
  REPLY_PANEL_GRIP_PX,
  REPLY_PANEL_PIN_PX,
  REPLY_PANEL_WIDTH_PX,
  beginReplyFade,
  clearOfPinned,
  dragReplyPanel,
  dropPinnedReply,
  finishReplyFade,
  movePinnedReply,
  nextReplyPanel,
  pinReply,
  placeReplyPanel,
  placeReplyStay,
  replyCrownMoved,
  replyHoldLeft,
  replyPanelHeight,
  unpinReply,
  type PinnedReply,
  type ReplyPanelRect,
  type ReplyPanelViewState,
} from '../../presenter/replyPanel.ts';

const EMPTY: ReplyPanelViewState = { text: null, fading: false, live: false };
/** The live film's key among the reported boxes; a pinned film's is its id. */
const LIVE = 'live';

type Point = { x: number; y: number };
type Place = { left: number; top: number };
type Size = { w: number; h: number };

interface Props {
  /** The page hands the host the function a new companion line is delivered through. */
  bind: (deliver: (text: string | null) => void) => void;
  /** The crown, when the body has moved. Ignored while the film stays in place. */
  onPlace: (deliver: (crown: Point | null) => void) => void;
  /** Companion prefs, the road the bubbles setting already rides. Absent: follow. */
  prefs?: (cb: (cmd: CompanionPrefsCommand) => void) => () => void;
  /** The crown, page pixels, or null when the head cannot be read. */
  anchor: () => Point | null;
  /** The boxes that take clicks: every film shown and not fading. The whole stage while a drag is in hand. */
  onRect: (rects: ReplyPanelRect[]) => void;
}

function crownOf(anchor: Props['anchor']): Point | null {
  try {
    const crown = anchor();
    if (!crown || !Number.isFinite(crown.x) || !Number.isFinite(crown.y)) return null;
    return { x: crown.x, y: crown.y };
  } catch {
    return null;
  }
}

const stageNow = (): Size => ({ w: window.innerWidth, h: window.innerHeight });

/**
 * The see-through reply films on the desktop presenter. The live film shows the newest line whole, as Markdown, and
 * fades 20 seconds after the companion stops offering it. A pinned line keeps a film of its own until it is unpinned.
 * Follow tracks the head and Stay keeps one place for the session; either way any film can be dragged by its top edge.
 */
export function ReplyPanelHost({ bind, onPlace, prefs, anchor, onRect }: Props) {
  const [view, setView] = useState<ReplyPanelViewState>(EMPTY);
  const [pins, setPins] = useState<PinnedReply[]>([]);
  const [follow, setFollow] = useState(true);
  // Stay mode: where a drag left the live film, for the session. Follow mode: where a drag left THIS line's film.
  const [stayAt, setStayAt] = useState<Place | null>(null);
  const [movedLine, setMovedLine] = useState<{ text: string; at: Place } | null>(null);
  const [crown, setCrown] = useState<Point | null>(null);
  const [liveDragging, setLiveDragging] = useState(false);
  const followLive = useRef(true);
  const nextPin = useRef(1);
  const ended = useRef<{ text: string; at: number } | null>(null);
  const rects = useRef(new Map<string, ReplyPanelRect | 'stage'>());
  const tell = useRef(onRect);
  followLive.current = follow;
  tell.current = onRect;

  const publish = useCallback(() => {
    const all = [...rects.current.values()];
    if (all.includes('stage')) {
      tell.current([{ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }]);
      return;
    }
    tell.current(all.filter((r): r is ReplyPanelRect => r !== 'stage'));
  }, []);
  const report = useCallback((key: string, rect: ReplyPanelRect | 'stage' | null) => {
    if (rect === null) rects.current.delete(key);
    else rects.current.set(key, rect);
    publish();
  }, [publish]);

  useEffect(() => {
    bind((source) => setView((state) => nextReplyPanel(state, source)));
  }, [bind]);

  useEffect(() => {
    onPlace((next) => {
      if (!followLive.current) return;
      setCrown((prev) => (replyCrownMoved(prev, next) ? next : prev));
    });
  }, [onPlace]);

  useEffect(() => {
    if (!prefs) return;
    return prefs((cmd) => setFollow(cmd.bubbleFollow !== false));
  }, [prefs]);

  // The 20 seconds start when the companion stops offering the line (its clear). Not while the film is in hand:
  // after the drop, a hold already over fades at once.
  useEffect(() => {
    const text = view.text;
    if (!text || view.live || view.fading) return;
    if (!ended.current || ended.current.text !== text) ended.current = { text, at: Date.now() };
    if (liveDragging) return;
    const left = replyHoldLeft(ended.current.at, Date.now(), false);
    if (left === null) return;
    if (left <= 0) {
      setView((state) => beginReplyFade(state));
      return;
    }
    const id = setTimeout(() => setView((state) => beginReplyFade(state)), left);
    return () => clearTimeout(id);
  }, [view.text, view.live, view.fading, liveDragging]);

  const livePlace = (size: Size): Place => {
    const stage = stageNow();
    if (view.text && movedLine && movedLine.text === view.text) return placeReplyStay(movedLine.at, stage, size);
    const base = follow ? placeReplyPanel(crown ?? crownOf(anchor), stage, size) : placeReplyStay(stayAt, stage, size);
    const pinnedBoxes = pins.filter((p) => !p.fading).map((p) => rects.current.get(String(p.id)))
      .filter((r): r is ReplyPanelRect => !!r && r !== 'stage');
    return clearOfPinned(base, size, pinnedBoxes, stage);
  };

  const pinLive = (at: Place) => {
    const id = nextPin.current++;
    setPins((list) => pinReply(list, id, view.text, at));
    setView(EMPTY);
    setMovedLine(null);
  };

  return (
    <>
      {pins.map((pin) => (
        <ReplyFilm
          key={pin.id}
          slot={String(pin.id)}
          text={pin.text}
          pinned
          fading={pin.fading}
          place={(size) => placeReplyStay({ left: pin.left, top: pin.top }, stageNow(), size)}
          onPin={() => setPins((list) => unpinReply(list, pin.id))}
          onMove={(at) => setPins((list) => movePinnedReply(list, pin.id, at))}
          onFaded={() => setPins((list) => dropPinnedReply(list, pin.id))}
          report={report}
        />
      ))}
      {view.text && (
        <ReplyFilm
          key={`live:${view.text}`}
          slot={LIVE}
          text={view.text}
          pinned={false}
          fading={view.fading}
          place={livePlace}
          onPin={pinLive}
          onMove={(at) => {
            if (follow) setMovedLine({ text: view.text!, at });
            else setStayAt(at);
          }}
          onDragging={setLiveDragging}
          onFaded={() => setView(finishReplyFade())}
          report={report}
        />
      )}
    </>
  );
}

/**
 * One film: the words as Markdown, the pin at the top right, the drag strip along the top edge. It lays its words out,
 * grows to them (up to the cap, then scrolls), and reports its box (the whole stage while it is in hand).
 */
export function ReplyFilm({ slot, text, pinned, fading, place, onPin, onMove, onDragging, onFaded, report }: {
  slot: string;
  text: string;
  pinned: boolean;
  fading: boolean;
  place: (size: Size) => Place;
  onPin: (at: Place) => void;
  onMove: (at: Place) => void;
  onDragging?: (dragging: boolean) => void;
  onFaded: () => void;
  report: (key: string, rect: ReplyPanelRect | 'stage' | null) => void;
}) {
  const body = useRef<HTMLDivElement | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ left: number; top: number; x: number; y: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const h = body.current?.scrollHeight ?? 0;
    setMeasured(h > 0 ? h : null);
  }, [text]);

  const grown = replyPanelHeight(measured, text);
  const size = { w: REPLY_PANEL_WIDTH_PX, h: grown.heightPx };
  const at = place(size);

  // A film that starts to fade lets go of a drag in hand: a faded film takes no pointer.
  useEffect(() => {
    if (!fading || !drag.current) return;
    drag.current = null;
    setDragging(false);
    onDragging?.(false);
  }, [fading, onDragging]);

  useEffect(() => {
    if (dragging) report(slot, 'stage');
    else report(slot, fading ? null : { left: at.left, top: at.top, width: size.w, height: size.h });
  }, [dragging, fading, at.left, at.top, size.w, size.h, slot, report]);
  useEffect(() => () => report(slot, null), [slot, report]);

  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    onDragging?.(false);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <div
      data-reply-film={pinned ? 'pinned' : 'live'}
      style={{
        position: 'absolute',
        left: at.left,
        top: at.top,
        width: size.w,
        height: size.h,
        boxSizing: 'border-box',
        overflowX: 'hidden',
        overflowY: grown.scrolls ? 'auto' : 'hidden',
        background: `color-mix(in srgb, var(--c-bg) ${Math.round(REPLY_PANEL_DARKNESS * 100)}%, transparent)`,
        color: 'var(--c-text)',
        border: '1px solid var(--c-border)',
        borderRadius: 16,
        padding: '28px 16px 8px',
        opacity: fading ? 0 : 1,
        transition: 'opacity 180ms linear, height 120ms linear',
        pointerEvents: fading ? 'none' : 'auto',
      }}
      onTransitionEnd={(event) => {
        if (event.propertyName === 'opacity' && fading) onFaded();
      }}
    >
      <div
        data-reply-grip=""
        onPointerDown={(event) => {
          if (fading || event.button !== 0) return;
          event.stopPropagation();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          drag.current = { left: at.left, top: at.top, x: event.clientX, y: event.clientY, h: size.h };
          setDragging(true);
          onDragging?.(true);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          onMove(dragReplyPanel(start, event.clientX, event.clientY, stageNow(), { w: REPLY_PANEL_WIDTH_PX, h: start.h }));
        }}
        onPointerUp={end}
        onPointerCancel={end}
        style={{ position: 'absolute', left: 0, top: 0, right: REPLY_PANEL_PIN_PX, height: REPLY_PANEL_GRIP_PX, cursor: dragging ? 'grabbing' : 'grab' }}
      />
      <button
        type="button"
        aria-pressed={pinned}
        onClick={() => onPin(at)}
        style={{ position: 'absolute', top: 6, right: 8, background: 'transparent', color: 'var(--c-text)', border: 'none', cursor: 'pointer' }}
      >
        {pinned ? 'Pinned' : 'Pin'}
      </button>
      <div ref={body} data-reply-words="">
        <NoteMarkdown text={text} ext="md" />
      </div>
    </div>
  );
}

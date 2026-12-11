import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { TERMINAL_THEME } from '@nakama/kit';
import { QUESTION_KEYS, type QuestionKey } from '@nakama/contracts/cli';
import '@xterm/xterm/css/xterm.css';
import { needsSocketTicket, ticketedSocketUrl } from '../lib/daemon.ts';

/** The terminal's font in px: the size it opens at, and the range a scaled view may take (below `min` a view scrolls
 *  inside its panel instead of shrinking past reading). Scaled sizes land on `step`, so a resize settles. */
export const TERMINAL_FONT = { base: 13, min: 7, max: 28, step: 0.5 } as const;
/** How long a burst of panel or window resizes has to go quiet before the terminal follows it (maximising fires many). */
const RESIZE_SETTLE_MS = 60;
/** The smallest grid a CLI is laid out at. A panel too small for it keeps this grid and scales the font down to fit
 *  (the floor of the 2026-11-22 ruling: a real resize to the panel's grid, font scaling only below this). */
export const TERMINAL_FLOOR = { cols: 60, rows: 12 } as const;

/** The grid a fitted terminal takes for the grid its panel fits: the panel's, never below the floor. */
export function flooredGrid(fits: { cols: number; rows: number }): { cols: number; rows: number; floored: boolean } {
  const cols = Math.max(TERMINAL_FLOOR.cols, fits.cols), rows = Math.max(TERMINAL_FLOOR.rows, fits.rows);
  return { cols, rows, floored: cols !== fits.cols || rows !== fits.rows };
}

interface Size { width: number; height: number }

/**
 * The font that lays a fixed grid across its panel: the grid drawn at `font` measures `screen`, so the font scales
 * with whichever axis of the panel binds first. Nothing to measure (a hidden 0×0 tab, a grid not painted yet) keeps
 * the font it has.
 */
export function scaledFontSize(panel: Size, screen: Size, font: number): number {
  if (!(panel.width > 0 && panel.height > 0 && screen.width > 0 && screen.height > 0)) return font;
  const scale = Math.min(panel.width / screen.width, panel.height / screen.height);
  const stepped = Math.floor((font * scale) / TERMINAL_FONT.step) * TERMINAL_FONT.step;
  return Math.min(TERMINAL_FONT.max, Math.max(TERMINAL_FONT.min, stepped));
}

export interface TerminalStats {
  cols: number;
  rows: number;
  bytes: number;
}

export interface TerminalRef {
  /** Send raw bytes to the PTY regardless of the `interactive` prop. */
  sendInput: (data: string) => void;
  /**
   * Force the connected TUI to repaint by jiggling the PTY size.
   * Ink-based apps (Claude Code, many others) ignore Ctrl+L but redraw
   * reliably on SIGWINCH.
   */
  requestRedraw: () => void;
  /**
   * One of the three question keys, by its name (ruling, 2026-12-01): the one input a viewer may send, for a
   * question its CLI asks at start. Only the key's own bytes go; the daemon refuses it unless that question is up.
   * A fixed view (`viewOf`) sends nothing.
   */
  pressQuestionKey: (key: QuestionKey) => void;
}

interface TerminalProps {
  /** PTY WebSocket URL — `/api/pty/:id`. Component owns the WS lifetime. */
  wsUrl: string;
  /** Forces a remount + reconnect when this string changes. */
  reconnectKey?: string;
  /** When true, keypresses are forwarded to the PTY. */
  interactive?: boolean;
  /** Fires whenever cols/rows or byte count changes. */
  onStats?: (stats: TerminalStats) => void;
  /** Fires for each raw chunk received from the PTY. Use for debug panels. */
  onRawChunk?: (chunk: string) => void;
  /**
   * This is a view of a terminal something else owns (a persona's conversation session), of this size. Its grid is
   * that size, never re-laid out, and the font is scaled so the grid fills the panel and follows its resizes. It
   * only looks: no frame is ever sent on the socket, so the page can neither type into that terminal nor resize
   * it, whatever `interactive` says.
   */
  viewOf?: { cols: number; rows: number };
  /**
   * This terminal shows a CLI the page does not own (a role CLI, the voice CLI). It is fitted to the page for
   * reading, and it never types into it: no input frame is ever sent on the socket.
   */
  viewer?: boolean;
  /**
   * A viewer that tells its CLI the panel's grid: `resize` frames only, debounced, never at 0×0, never input. For a
   * CLI whose owner applies a size only between turns (the held conversation session); a CLI read off its screen
   * mid-turn stays a plain viewer.
   */
  tellsSize?: boolean;
}

export const Terminal = forwardRef<TerminalRef, TerminalProps>(function Terminal(
  { wsUrl, reconnectKey, interactive = false, onStats, onRawChunk, viewOf, viewer = false, tellsSize = false },
  ref,
) {
  const viewCols = viewOf?.cols, viewRows = viewOf?.rows;
  /** A view of a known size: drawn at that size, never fitted. */
  const looksOnly = viewCols !== undefined && viewRows !== undefined;
  /** A view or a viewer sends nothing: every path to the socket asks this first. */
  const silent = looksOnly || viewer;
  /** Who sends `resize` frames: the page's own terminal, and a viewer that tells its size. Never a fixed view. */
  const tells = !looksOnly && (!viewer || tellsSize);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const interactiveRef = useRef(interactive);
  const wsRef = useRef<WebSocket | null>(null);
  const onStatsRef = useRef(onStats);
  const onRawChunkRef = useRef(onRawChunk);

  useEffect(() => {
    interactiveRef.current = interactive;
  }, [interactive]);
  useEffect(() => {
    onStatsRef.current = onStats;
  }, [onStats]);
  useEffect(() => {
    onRawChunkRef.current = onRawChunk;
  }, [onRawChunk]);

  const termInstanceRef = useRef<XTerm | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      sendInput(data: string) {
        if (silent) return;
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: 'input', data }));
      },
      pressQuestionKey(key: QuestionKey) {
        if (looksOnly || !Object.hasOwn(QUESTION_KEYS, key)) return;
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ type: 'input', data: QUESTION_KEYS[key] }));
      },
      requestRedraw() {
        if (silent) return;
        const ws = wsRef.current;
        const term = termInstanceRef.current;
        if (!ws || !term || ws.readyState !== WebSocket.OPEN) return;
        const { cols, rows } = term;
        const shrunk = Math.max(2, rows - 1);
        ws.send(JSON.stringify({ type: 'resize', cols, rows: shrunk }));
        setTimeout(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify({ type: 'resize', cols, rows }));
        }, 60);
      },
    }),
    [silent, looksOnly],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let bytesSeen = 0;
    const reportStats = (term: XTerm) => {
      onStatsRef.current?.({ cols: term.cols, rows: term.rows, bytes: bytesSeen });
    };

    const term = new XTerm({
      fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, monospace',
      fontSize: TERMINAL_FONT.base,
      lineHeight: 1.2,
      theme: { ...TERMINAL_THEME },
      cursorBlink: true,
      convertEol: true,
      scrollback: 5000,
      allowProposedApi: false,
    });
    termInstanceRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    if (looksOnly) {
      // The owner's size is the size: what it paints is laid out for exactly these columns and rows.
      term.resize(viewCols, viewRows);
    } else {
      try {
        fit.fit();
      } catch {
        /* container can be 0×0 mid-mount */
      }
    }
    reportStats(term);

    /** The socket, once open: at once, or after the window mints its one-use ticket (lib/daemon.ts, the panel proof). */
    let ws: WebSocket | null = null;
    let disposed = false;

    /** A view's grid is the owner's: only its font follows the panel. Nothing here touches the socket. */
    const scaleView = () => {
      const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
      if (!screen) return;
      const font = term.options.fontSize ?? TERMINAL_FONT.base;
      const next = scaledFontSize({ width: container.clientWidth, height: container.clientHeight },
        { width: screen.offsetWidth, height: screen.offsetHeight }, font);
      if (next !== font) term.options.fontSize = next;
    };

    /** The size last told to the CLI: a settled resize that found the same grid tells it nothing. */
    let told: { cols: number; rows: number } | null = null;
    /** Lay the grid out for the panel: the fit's grid at the base font, or, below the floor, the floor's grid with
     *  the font scaled down until it fits. */
    const layOut = () => {
      if (term.options.fontSize !== TERMINAL_FONT.base) term.options.fontSize = TERMINAL_FONT.base;
      const fits = fit.proposeDimensions?.();
      if (!fits || !(fits.cols > 0 && fits.rows > 0)) { fit.fit(); return; }
      const grid = flooredGrid(fits);
      if (!grid.floored) { fit.fit(); return; }
      if (term.cols !== grid.cols || term.rows !== grid.rows) term.resize(grid.cols, grid.rows);
      scaleView();
    };
    const fitAndTell = (always: boolean) => {
      try {
        layOut();
        const same = told?.cols === term.cols && told?.rows === term.rows;
        const socket = ws;
        if (tells && socket && socket.readyState === WebSocket.OPEN && (always || !same)) {
          socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
          told = { cols: term.cols, rows: term.rows };
        }
        reportStats(term);
      } catch {
        /* ignore — fit can throw if container shrinks to 0 momentarily */
      }
    };

    /** The panel moved: follow it once the burst settles, and never on a hidden 0×0 tab. */
    let settle: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      if (looksOnly) scaleView(); else fitAndTell(false);
    };
    const onResize = () => {
      clearTimeout(settle);
      settle = setTimeout(follow, RESIZE_SETTLE_MS);
    };
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(onResize);
    ro.observe(container);
    if (looksOnly) onResize(); // the first paint lays the grid out; scale it once that has a size

    const connect = (url: string) => {
      if (disposed) return;
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      ws = socket;
      wsRef.current = socket;
      socket.addEventListener('open', () => {
        if (!looksOnly) fitAndTell(true);
      });
      socket.addEventListener('message', (e) => {
        let chunk: string;
        if (typeof e.data === 'string') {
          chunk = e.data;
        } else {
          chunk = new TextDecoder('utf-8').decode(new Uint8Array(e.data as ArrayBuffer));
        }
        term.write(chunk);
        bytesSeen += chunk.length;
        reportStats(term);
        onRawChunkRef.current?.(chunk);
      });
      socket.addEventListener('close', () => {
        term.writeln('\r\n\x1b[2;37m[disconnected]\x1b[0m');
      });
      socket.addEventListener('error', () => {
        term.writeln('\r\n\x1b[31m[ws error]\x1b[0m');
      });
    };
    if (needsSocketTicket()) void ticketedSocketUrl(wsUrl).then(connect);
    else connect(wsUrl);

    const inputDisposable = term.onData((data) => {
      if (silent || !interactiveRef.current) return;
      const socket = ws;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify({ type: 'input', data }));
      } catch {
        /* ignore */
      }
    });

    return () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(settle);
      ro.disconnect();
      inputDisposable.dispose();
      disposed = true;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      wsRef.current = null;
      termInstanceRef.current = null;
      term.dispose();
    };
  }, [wsUrl, reconnectKey, looksOnly, silent, tells, viewCols, viewRows]);

  return <div ref={containerRef} className={looksOnly ? 'h-full w-full overflow-auto' : 'h-full w-full overflow-hidden'} />;
});

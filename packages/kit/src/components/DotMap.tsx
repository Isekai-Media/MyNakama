/** The hues a dot may take: theme roles, so the map follows every theme. */
export type DotHue = 'accent' | 'accent-2' | 'ok' | 'attention' | 'action' | 'muted';

const FILL: Record<DotHue, string> = {
  accent: 'fill-accent',
  'accent-2': 'fill-accent-2',
  ok: 'fill-ok',
  attention: 'fill-attention',
  action: 'fill-action',
  muted: 'fill-ink-muted',
};
const DOT_RADIUS = 4.5;
const LIT_SCALE = 1.6;

/**
 * Things and how they link, drawn as a map: a dot per thing in its group's patch, a solid line per direct link and a
 * dashed one per looser link, the patches named. Pointing at a dot lights it and its lines (`lit`); pressing it opens
 * it. Positions come from the screen's layout; the map only draws. Words about the dot pointed at sit beside the map.
 */
export function DotMap({ label, width, height, regions, dots, links, lit, onPoint, onOpen }: {
  /** What the map shows, read aloud. */
  label: string;
  width: number;
  height: number;
  /** The patch names, each centred over its patch. */
  regions: ReadonlyArray<{ id: string; label: string; x: number; y: number }>;
  dots: ReadonlyArray<{ id: string; label: string; x: number; y: number; hue: DotHue }>;
  links: ReadonlyArray<{ from: string; to: string; dashed?: boolean }>;
  lit: string | null;
  onPoint: (id: string | null) => void;
  onOpen: (id: string) => void;
}) {
  const at = new Map(dots.map((d) => [d.id, d]));
  return (
    <svg data-kit="dot-map" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="w-full h-auto rounded-card bg-surface border border-line">
      {regions.map((r) => (
        <text key={r.id} x={r.x} y={r.y} textAnchor="middle" className="fill-ink-muted text-caption">{r.label}</text>
      ))}
      {links.map((l) => {
        const a = at.get(l.from);
        const b = at.get(l.to);
        if (!a || !b) return null;
        const on = lit === l.from || lit === l.to;
        return (
          <line
            key={`${l.from}>${l.to}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            strokeDasharray={l.dashed ? '3 3' : undefined}
            className={on ? 'stroke-accent opacity-90' : 'stroke-line opacity-60'}
          />
        );
      })}
      {dots.map((d) => (
        <circle
          key={d.id}
          cx={d.x}
          cy={d.y}
          r={lit === d.id ? DOT_RADIUS * LIT_SCALE : DOT_RADIUS}
          role="button"
          tabIndex={0}
          aria-label={d.label}
          className={`${FILL[d.hue]} cursor-pointer focus:outline-none`}
          onMouseEnter={() => onPoint(d.id)}
          onMouseLeave={() => onPoint(null)}
          onFocus={() => onPoint(d.id)}
          onBlur={() => onPoint(null)}
          onClick={() => onOpen(d.id)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onOpen(d.id); }}
        />
      ))}
    </svg>
  );
}

import type { ReactNode } from 'react';
import { SCALE, THEMES } from './themes.ts';

const TH = 'text-left text-eyebrow uppercase tracking-wider text-ink-muted py-2 pr-4';
const TD = 'py-2 pr-4 text-caption text-ink align-middle';

/** The type scale, drawn from the tokens in scale.css (each sample uses its own token's variables). */
export function TypeScalePage() {
  return (
    <table className="w-full">
      <thead><tr><th className={TH}>Role</th><th className={TH}>Size / line / weight</th><th className={TH}>Sample</th></tr></thead>
      <tbody className="divide-y divide-line">
        {SCALE.type.map((t) => (
          <tr key={t.role} data-type-role={t.role}>
            <td className={`${TD} font-mono`}>text-{t.role}</td>
            <td className={`${TD} text-ink-muted`}>{t.size} / {t.lineHeight} / {t.weight}</td>
            <td className={TD}>
              <span
                className="text-ink"
                style={{
                  fontSize: `var(--text-${t.role})`,
                  lineHeight: `var(--text-${t.role}--line-height)`,
                  fontWeight: `var(--text-${t.role}--font-weight, 400)`,
                  fontFamily: t.role === 'mono' ? 'var(--font-mono)' : undefined,
                }}
              >
                Nakama, your AI companion
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Rows({ title, rows, demo }: { title: string; rows: Array<{ name: string; value: string }>; demo: (name: string) => ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-section text-ink">{title}</h2>
      <table className="w-full">
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.name}>
              <td className={`${TD} font-mono w-64`}>{r.name}</td>
              <td className={`${TD} text-ink-muted w-72`}>{r.value}</td>
              <td className={TD}>{demo(r.name)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The colour roles per theme and the spec's scales, all read from the token files (gallery/tokenFiles.ts). */
export function TokensPage() {
  const vars = Object.keys(THEMES[0]?.vars ?? {});
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h2 className="text-section text-ink">Colour per theme</h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className={TH}>Variable</th>
                {THEMES.map((t) => <th key={t.id} className={TH}>{t.label}<span className="block normal-case tracking-normal font-normal">{t.note}</span></th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {vars.map((v) => (
                <tr key={v}>
                  <td className={`${TD} font-mono`}>{v}</td>
                  {THEMES.map((t) => (
                    <td key={t.id} className={TD}>
                      <span className="flex items-center gap-2">
                        <span className="size-5 rounded-control border border-line shrink-0" style={{ background: t.vars[v] }} />
                        <span className="font-mono text-ink-muted">{t.vars[v]}</span>
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Rows title="Spacing" rows={SCALE.spacing} demo={(n) => <span className="block h-3 rounded-pill bg-accent" style={{ width: `var(${n})` }} />} />
      <Rows title="Radius" rows={SCALE.radius} demo={(n) => <span className="block size-10 border border-line bg-surface-raised" style={{ borderRadius: `var(${n})` }} />} />
      <Rows title="Border widths" rows={SCALE.border} demo={(n) => <span className="block w-24 h-6 border-line bg-surface" style={{ borderWidth: `var(${n})`, borderStyle: 'solid' }} />} />
      <Rows title="Elevation" rows={SCALE.elevation} demo={(n) => <span className="block w-24 h-10 rounded-card bg-surface text-accent" style={{ boxShadow: `var(${n})` }} />} />
      <Rows title="Icon sizes" rows={SCALE.icon} demo={(n) => <span className="block bg-accent rounded-control" style={{ width: `var(${n})`, height: `var(${n})` }} />} />
    </div>
  );
}

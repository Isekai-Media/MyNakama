import { useEffect, useState } from 'react';
import { Btn, Collapsible, CompanionArt, Icon, NAKAMA_MARK } from '../src/index.ts';
import { ENTRIES, type Entry } from './registry.tsx';
import { THEMES, applyTheme, initialTheme } from './themes.ts';
import { GroupPage, groupSlug, purposeOf } from './docs.tsx';

const GROUPS = [...new Set(ENTRIES.map((e) => e.group))];

/** What the address shows: a component page, or a group's overview (`#/group/<slug>`). */
type Route = { kind: 'entry'; entry: Entry } | { kind: 'group'; group: string };

const routeFromHash = (): Route => {
  const id = window.location.hash.replace(/^#\/?/, '');
  if (id.startsWith('group/')) {
    const group = GROUPS.find((g) => groupSlug(g) === id.slice('group/'.length));
    if (group) return { kind: 'group', group };
  }
  return { kind: 'entry', entry: ENTRIES.find((e) => e.id === id) ?? ENTRIES[0]! };
};

/** The gallery: a header with the mark, groups of pages on the left (each folds, and its name opens its overview),
 *  the page on the right. A mock screen takes the full width under the header. Address: `#/<page id>` or
 *  `#/group/<slug>`, optional `?theme=<id>`. The overview and purpose words come from SPEC.md (gallery/docs.tsx). */
export function App() {
  const [route, setRoute] = useState(routeFromHash);
  const [theme, setTheme] = useState(initialTheme);

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const current = THEMES.find((t) => t.id === theme);
  const next = () => {
    const i = THEMES.findIndex((t) => t.id === theme);
    setTheme(THEMES[(i + 1) % THEMES.length]!.id);
  };
  const group = route.kind === 'group' ? route.group : route.entry.group;
  const where = route.kind === 'group' ? `${group} · Overview` : `${group} · ${route.entry.title}`;
  const purpose = route.kind === 'entry' ? purposeOf(route.entry) : null;

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <header data-gallery="header" className="flex items-center gap-4 px-4 py-3 border-b border-line bg-surface shadow-raised">
        <a href="#/group/foundations" className="flex items-center gap-3 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent">
          <img src={NAKAMA_MARK} alt="" className="size-8 shrink-0" />
          <span className="flex flex-col">
            <span className="text-card-title text-ink">Nakama kit</span>
            <span className="text-caption text-ink-muted">Components and design spec</span>
          </span>
        </a>
        <span className="hidden md:block h-8 border-l border-line" aria-hidden />
        <span className="text-caption text-ink-muted hidden sm:inline">{where}</span>
        <span className="flex-1" />
        <span className="hidden sm:flex" aria-hidden><CompanionArt companion="dragon" size="sm" /></span>
        <Btn variant="secondary" icon={<Icon name="sun" />} onClick={next} aria-label={`Theme: ${current?.label ?? theme}. Switch theme`}>
          Theme: {current?.label ?? theme}
        </Btn>
      </header>
      {route.kind === 'entry' && route.entry.mock ? (
        <div className="flex-1 flex flex-col">{route.entry.render()}</div>
      ) : (
        <div className="flex-1 flex flex-col md:flex-row min-h-0">
          <nav aria-label="Components" className="md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-line bg-surface p-3 flex flex-col gap-2 overflow-y-auto">
            {GROUPS.map((g) => {
              const onGroup = route.kind === 'group' && route.group === g;
              return (
                <Collapsible
                  key={g}
                  id={`kit.gallery.${groupSlug(g)}`}
                  title={
                    <a
                      href={`#/group/${groupSlug(g)}`}
                      aria-current={onGroup ? 'page' : undefined}
                      className={`hover:text-accent ${onGroup ? 'text-accent' : ''}`}
                    >
                      {g}
                    </a>
                  }
                >
                  {ENTRIES.filter((e) => e.group === g).map((e) => {
                    const on = route.kind === 'entry' && e.id === route.entry.id;
                    return (
                      <a
                        key={e.id}
                        href={`#/${e.id}`}
                        aria-current={on ? 'page' : undefined}
                        className={`rounded-control px-2 py-1 text-body ${on ? 'bg-accent/15 text-accent' : 'text-ink hover:bg-surface-raised'}`}
                      >
                        {e.title}
                      </a>
                    );
                  })}
                </Collapsible>
              );
            })}
          </nav>
          <main className="flex-1 min-w-0 p-6 flex flex-col gap-6">
            {route.kind === 'group' ? (
              <>
                <header className="flex flex-col gap-1">
                  <span className="text-eyebrow uppercase tracking-wider text-ink-muted">Overview</span>
                  <h1 className="text-page-title text-ink">{route.group}</h1>
                </header>
                <GroupPage group={route.group} entries={ENTRIES.filter((e) => e.group === route.group)} />
              </>
            ) : (
              <>
                <header className="flex flex-col gap-1">
                  <h1 className="text-page-title text-ink">{route.entry.title}</h1>
                  {purpose && <p data-purpose className="text-body text-ink-muted max-w-3xl">{purpose}</p>}
                </header>
                {route.entry.render()}
              </>
            )}
          </main>
        </div>
      )}
    </div>
  );
}

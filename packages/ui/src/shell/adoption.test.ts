/**
 * The app builds from the kit (docs/ui/CHANGE_WORKFLOW.md, packages/kit/SPEC.md § Building Nakama's UI). The rules are
 * the script scripts/check-ui.mjs, run over every file under packages/ui/src; this suite runs the same rules, so a file
 * that breaks them fails the tests as well as the build, and it pins what each rule catches and what it lets through.
 */
import { describe, expect, it } from 'vitest';
import { checkAdapter, checkFiles, checkShellColours, checkSource, checkStyle, checkUi, EXEMPT, format, isCheckedFile, kindOf, SHELL } from '../../scripts/check-ui.mjs';

const rules = (source: string, kind?: 'shell' | 'screen' | 'helper') => checkSource(source, kind).map((o) => o.what);

describe('the whole tree', () => {
  it('passes every rule today, the named exemptions aside', () => {
    expect(checkUi().map(format)).toEqual([]);
  });

  it('a new file nobody listed is checked from its first line: one that breaks a rule fails', () => {
    const fresh = { rel: 'pages/brandNew/NewPanel.tsx', source: '<button className="rounded bg-zinc-800 text-sm">Go</button>' };
    expect(Object.hasOwn(EXEMPT, fresh.rel)).toBe(false);
    expect(checkFiles([fresh]).map((p) => p.what)).toEqual(['rounded', 'bg-zinc-800', 'text-sm', '<button>']);
    expect(checkUi([fresh]).some((p) => p.file === 'packages/ui/src/pages/brandNew/NewPanel.tsx' && p.what === '<button>')).toBe(true);
    expect(checkFiles([{ rel: 'onboarding/fresh.css', source: '.x { color: #fff; background: rgb(0 0 0 / .4); }' }]).map((p) => p.what)).toEqual(['#fff', 'rgb(']);
  });

  it('an exemption is exact and only shrinks: a listed file is skipped, and one that passes now must come off', () => {
    const listed = Object.keys(EXEMPT)[0]!;
    expect(checkFiles([{ rel: listed, source: '<button>x</button>' }])).toEqual([]);
    expect(checkFiles([{ rel: listed, source: '<Card title="ok" />' }]).map((p) => p.rule)).toEqual([expect.stringMatching(/passes now: take it off EXEMPT/)]);
    expect(checkUi([]).filter((p) => /listed in EXEMPT but not found/.test(p.rule))).toHaveLength(Object.keys(EXEMPT).length);
    for (const [rel, why] of Object.entries(EXEMPT)) {
      expect(rel.endsWith('/'), rel).toBe(false);
      expect(why.length, rel).toBeGreaterThan(20);
    }
  });

  it('knows the shell, a screen, a helper and a stylesheet by path, and reads no tests or test kits', () => {
    expect(SHELL).toContain('shell/');
    expect([kindOf('shell/AppNav.tsx'), kindOf('components/Layout.tsx'), kindOf('pages/Overview.tsx'), kindOf('lib/theme.ts'), kindOf('styles/globals.css')])
      .toEqual(['shell', 'shell', 'screen', 'helper', 'style']);
    expect(isCheckedFile('pages/streamer/glanceData.ts')).toBe(true);
    expect(isCheckedFile('pages/streamer/Streamer.tsx')).toBe(true);
    expect(isCheckedFile('styles/globals.css')).toBe(true);
    expect(isCheckedFile('pages/streamer/streamer.test.ts')).toBe(false);
    expect(isCheckedFile('pages/streamer/streamer.test.tsx')).toBe(false);
    expect(isCheckedFile('avatar/stage/testkit/d3.ts')).toBe(false);
    expect(isCheckedFile('avatar/stage/host/marksV2.testkit.ts')).toBe(false);
  });
});

describe('colours outside the kit themes', () => {
  it('a stylesheet names theme variables; a hex, rgb(), hsl(), white or black value is caught, a comment is not', () => {
    expect(checkStyle('.a { color: var(--c-text); background: color-mix(in srgb, var(--c-accent) 35%, transparent); }')).toEqual([]);
    expect(checkStyle('/* #fff and rgb(0 0 0) in prose */\n.a { color: #fff; }\n.b { fill: hsl(0 0% 0%); border-color: black; }').map((o) => [o.line, o.what]))
      .toEqual([[2, '#fff'], [3, 'hsl('], [3, 'black']]);
  });

  it('the modern colour forms are caught too: color(), lab(), lch(), hwb(), oklab(), a named colour as the whole value, and %23 hex in a url()', () => {
    const style = [
      '.a { color: color(display-p3 1 0 0); }',
      '.b { background: lab(50% 40 59); }',
      '.c { border-color: lch(52% 72 50); }',
      '.d { fill: hwb(0 0% 0%); }',
      '.e { stroke: oklab(0.6 0.2 0.1); }',
      '.f { color: red; }',
      '.g { outline-color: Tomato !important }',
      '.h { mask: url("data:image/svg+xml,%3Csvg fill=%27%23fff%27/%3E"); }',
    ].join('\n');
    expect(checkStyle(style).map((o) => [o.line, o.what])).toEqual([
      [1, 'color('], [2, 'lab('], [3, 'lch('], [4, 'hwb('], [5, 'oklab('], [6, 'red'], [7, 'Tomato'], [8, '%23fff'],
    ]);
    // A named colour inside a longer value or a name (an animation, a grid area) is not a colour value.
    expect(checkStyle('.a { animation: red-pulse 1s; grid-area: tomato-box; transition: color 1s; }')).toEqual([]);
  });

  it('a colour kept in a plain string in a .ts helper is caught: a function form, or a named colour as the whole string in a colour place', () => {
    const helper = "export const A = 'lch(52% 72 50)';\nexport const badgeColour = 'white';\nexport const mark = { fill: 'tomato' };\nexport const D = 'red-alert';";
    expect(checkSource(helper, 'helper').map((o) => [o.line, o.what])).toEqual([[1, 'lch('], [2, 'white'], [3, 'tomato']]);
    // The same word as an id or a label is no colour: the purple theme, the snow ground.
    expect(checkSource("export const THEMES = [{ id: 'purple', label: 'Purple' }];\nexport const GROUNDS = ['grass', 'snow'];", 'helper')).toEqual([]);
  });

  it('a hex-shaped id selector is no colour: hex counts only inside a declaration value', () => {
    expect(checkStyle('#add { color: var(--c-text); }\n#fade:hover, .x #bad { opacity: 0.5; }')).toEqual([]);
    expect(checkStyle('#add { color: #add; }').map((o) => [o.line, o.what])).toEqual([[1, '#add']]);
  });

  it("the desktop window's colour and the page's theme colour are the kit's dark --c-bg", () => {
    const dark = ':root, [data-theme="dark"] { --c-bg: #0b0a14; }';
    const html = '<meta name="theme-color" content="#0b0a14" />';
    expect(checkShellColours({ dark, conf: { 'src-tauri/tauri.conf.json': '{ "backgroundColor": "#0B0A14" }' }, html })).toEqual([]);
    expect(checkShellColours({ dark, conf: { 'src-tauri/tauri.conf.json': '{ "backgroundColor": "#000000" }' }, html: '<meta name="theme-color" content="#111" />' }).map((o) => o.what))
      .toEqual(['#000000', '#111']);
  });
});

describe('what a screen may write', () => {
  it('layout, and plain text in a type role and an ink role, pass', () => {
    expect(rules(`
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter">
        <Card className={streamer ? 'xl:col-span-4' : 'xl:col-span-6'} />
        <span className={\`flex flex-col gap-4 flex-1 min-w-0 mt-auto \${wide ? 'sm:w-1/2' : ''}\`} />
        <span role="alert" className="text-caption text-action">{error}</span>
      </div>`)).toEqual([]);
  });

  it('a fill, border, radius, shadow or ring is a missing kit component, behind a breakpoint too', () => {
    expect(rules('<div className="rounded-xl bg-surface border border-line p-5 lg:shadow-raised" />'))
      .toEqual(['rounded-xl', 'bg-surface', 'border', 'border-line', 'lg:shadow-raised']);
  });

  it('a hardcoded colour is caught as a class, as an older name, as a literal, and in a table of classes', () => {
    expect(rules('<p className="text-zinc-500 bg-nakama-panel" />')).toEqual(['text-zinc-500', 'bg-nakama-panel']);
    expect(rules("const DOT = { running: 'bg-emerald-500', idle: 'bg-zinc-700' };")).toEqual(['bg-emerald-500', 'bg-zinc-700']);
    expect(rules("const accent = '#8b5cf6';")).toEqual(['#8b5cf6']);
    expect(rules("const veil = 'rgb(0 0 0 / 0.4)';")).toEqual(['rgb(']);
  });

  it('a raw text size, a raw weight, an arbitrary value and an inline style are caught', () => {
    expect(rules('<p className="text-sm font-semibold w-[220px]" style={{ gap: 3 }} />')).toEqual(['text-sm', 'font-semibold', 'w-[220px]', 'style={']);
  });

  it('a raw element with a look of its own is caught; the kit has a component for it, or gets one first', () => {
    expect(rules('<><button type="button" onClick={go}>Go</button><input type="range" /><a href="/x">x</a><img src={art} /><h1>Title</h1></>'))
      .toEqual(['<button>', '<input>', '<a>', '<img>', '<h1>']);
    expect(rules('const [value, setValue] = useState<string | null>(null); const list: Array<{ id: string }> = [];')).toEqual([]);
  });

  it('a screen never places its own frame; the shell may', () => {
    const source = "import { ActionBanner, Card, type Notice, NotificationBell, Page } from '@nakama/kit';";
    expect(rules(source, 'screen')).toEqual(['ActionBanner, NotificationBell, Page']);
    expect(rules(source, 'shell')).toEqual([]);
    expect(rules("import { Card, ListRow } from '@nakama/kit';")).toEqual([]);
  });

  it('prose in a comment is never read as code', () => {
    expect(rules('// a border, a fill: bg-zinc-900 and <button> belong to the kit\n/* text-sm #8b5cf6 */\n<Card />')).toEqual([]);
  });

  it('a path goes on screen only through displayPath or a show… helper, as a child or a prop', () => {
    expect(rules('<p title={view.dataDir}>{dataDir}{view.root}{logFolder(dataDir)}</p>')).toEqual(['view.dataDir', 'dataDir', 'view.root', 'logFolder(dataDir)']);
    expect(rules('<p>{displayPath(dataDir, { dataDir })}{showFile(entry.path)}{lastSegment(root)}</p>')).toEqual([]);
    expect(rules('const opts = { dataDir };')).toEqual([]);
  });

  // Fix round (review finding 3): four ways the rules were walked past.
  it('a class inside a template literal\'s ${…} is read, in className and in a kept string', () => {
    expect(rules("<p className={`flex ${on ? 'bg-red-500' : ''}`} />")).toEqual(['bg-red-500']);
    expect(rules('const c = `flex ${on ? "rounded-xl" : \'\'}`;')).toEqual(['rounded-xl']);
  });

  it('a frame imported with double quotes, or the kit imported whole, is still the screen placing its frame', () => {
    expect(rules('import { Card, Page } from "@nakama/kit";', 'screen')).toEqual(['Page']);
    expect(rules("import * as K from '@nakama/kit';", 'screen')).toEqual(['* as K']);
    expect(rules('import * as K from "@nakama/kit";', 'shell')).toEqual([]);
  });

  it('any braced expression holding a path name is a path on screen, cwd, location and home included', () => {
    expect(rules("<p>{`${dir}/x`}{dir ?? ''}{cwd}{home}{location}</p>")).toEqual(['`${dir}/x`', "dir ?? ''", 'cwd', 'home', 'location']);
    expect(rules('<p title={entry.cwd ?? \'none\'} />')).toEqual(["entry.cwd ?? 'none'"]);
    expect(rules("<p>{displayPath(`${dir}/x`, bases)}{files.length}{dir ? 'Change' : 'Choose'}{a.path === b.path ? 'same' : 'other'}</p>")).toEqual([]);
    expect(rules("<p>{dir || 'none'}{dataDir ? show(dataDir) : 'unknown'}</p>")).toEqual(["dir || 'none'"]);
    expect(rules('<ul>{rows.map((r) => <Row key={r.path} label={r.name} />)}</ul>')).toEqual([]);
  });

  it('a .ts helper gets the string rules, never the element or path rules (it holds no JSX)', () => {
    expect(checkSource("export const DOT = { on: 'bg-red-500' };\nconst t: Array<a> = [];", 'helper').map((o) => o.what)).toEqual(['bg-red-500']);
    expect(checkSource('async function get(path: string): Promise<T> {\n  return fetch(path);\n}', 'helper')).toEqual([]);
  });

  it('names the line', () => {
    expect(checkSource('<Card>\n  <div>\n    <p className="text-sm" />\n  </div>\n</Card>')[0]).toMatchObject({ line: 3, what: 'text-sm' });
  });
});

describe('what an adapter may import', () => {
  it('types from anywhere, values from the contracts, the kit and other plain modules', () => {
    expect(checkAdapter(`
      import type { ComponentProps } from 'react';
      import type { DaemonState } from '../store/connection.ts';
      import { unknownObsScene } from '../api/obsScenes.ts';
      import { LINK, type LinkState } from '@nakama/kit';
      export const f = (s: DaemonState) => s;`)).toEqual([]);
  });

  it('no UI or state library, no store, no component, no call and no browser object', () => {
    const what = checkAdapter(`
      import { useMemo } from 'react';
      import { useConnection } from '../store/connection.ts';
      import { Thing } from '../components/Thing.tsx';
      export const f = () => fetch('/api/health');
      export const g = () => window.location.href + localStorage.getItem('x');`).map((o) => o.what);
    expect(what).toEqual(['react', '../store/connection.ts', '../components/Thing.tsx', 'fetch', 'window', 'localStorage']);
  });
});

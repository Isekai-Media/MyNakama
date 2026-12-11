/** The windows Rust opens land on a route the ui serves: each `*_ROUTE` const in src-tauri is a `<Route path>` in App.tsx. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const RUST_SRC = new URL('../../../../src-tauri/src/', import.meta.url);
const appTsx = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

/** The four window routes Rust builds a URL to, by file and const; a moved file or a renamed const fails here. */
const WINDOW_ROUTES = [
  { file: 'chat_widget.rs', name: 'CHAT_WIDGET_ROUTE' },
  { file: 'stage_preview.rs', name: 'STAGE_PREVIEW_ROUTE' },
  { file: 'presenter.rs', name: 'PRESENTER_ROUTE' },
  { file: 'talk_box.rs', name: 'TALK_ROUTE' },
] as const;

/** The string value of `const <name>: &str = "...";` in a Rust file, or undefined when it is not there. */
function rustRoute(file: string, name: string): string | undefined {
  const source = readFileSync(new URL(file, RUST_SRC), 'utf8');
  return new RegExp(`\\bconst\\s+${name}\\s*:\\s*&(?:'static\\s+)?str\\s*=\\s*"([^"]*)"\\s*;`).exec(source)?.[1];
}

/** Every literal `<Route path="...">` in App.tsx, across line breaks. */
const appPaths = new Set([...appTsx.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]!));

describe('the window routes Rust opens', () => {
  for (const { file, name } of WINDOW_ROUTES) {
    it(`${file} ${name} is a route App.tsx serves`, () => {
      const route = rustRoute(file, name);
      expect(route, `${name} not found in src-tauri/src/${file}`).toBeTypeOf('string');
      expect(route, `${name} is empty`).not.toBe('');
      expect(appPaths.has(route!), `App.tsx has no <Route path="${route}"> for ${name}`).toBe(true);
    });
  }

  it('reads App.tsx routes at all (the matcher is not silently empty)', () => {
    expect(appPaths.has('settings')).toBe(true);
  });
});

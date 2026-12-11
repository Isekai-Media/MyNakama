/**
 * Reads the token files themselves, so the gallery's theme switch and token pages never hold a typed-out copy:
 * the theme registry (themes/index.css) in its order, each theme file's header and variables, and the spec's scales.
 * Pure text parsing, shared with the tests.
 */
export interface ThemeFile {
  /** The data-theme value (the header's first field). */
  id: string;
  label: string;
  note: string;
  vars: Record<string, string>;
}

/** The theme files named by the registry, in its order. */
export function registryOrder(indexCss: string): string[] {
  return [...indexCss.matchAll(/@import\s+"\.\/([^"]+\.css)";/g)].map((m) => m[1]!);
}

/** `--name: value;` pairs of a block of CSS, with comments removed. */
export function cssVars(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

/** A theme file: its header `/* @theme <id> | <Label> | <note> *\/` and its variables. */
export function parseTheme(css: string): ThemeFile | null {
  const head = /\/\*\s*@theme\s+([\w-]+)\s*\|\s*([^|]+?)\s*\|\s*([\s\S]*?)\*\//.exec(css);
  if (!head) return null;
  return { id: head[1]!, label: head[2]!, note: head[3]!.trim(), vars: cssVars(css) };
}

/** The themes in registry order, from the raw files keyed by file name. */
export function loadThemes(indexCss: string, files: Record<string, string>): ThemeFile[] {
  return registryOrder(indexCss).flatMap((name) => {
    const t = files[name] && parseTheme(files[name]!);
    return t ? [t] : [];
  });
}

export interface ScaleGroups {
  type: Array<{ role: string; size: string; lineHeight: string; weight: string }>;
  spacing: Array<{ name: string; value: string }>;
  radius: Array<{ name: string; value: string }>;
  border: Array<{ name: string; value: string }>;
  elevation: Array<{ name: string; value: string }>;
  icon: Array<{ name: string; value: string }>;
}

/** The spec's scales from scale.css. A role with no weight token is regular (400). */
export function parseScale(scaleCss: string): ScaleGroups {
  const v = cssVars(scaleCss);
  const keys = Object.keys(v);
  const pick = (re: RegExp) => keys.filter((k) => re.test(k)).map((k) => ({ name: k, value: v[k]! }));
  const type = keys
    .filter((k) => /^--text-[\w-]+$/.test(k) && !k.includes('--', 2))
    .map((k) => ({ role: k.slice('--text-'.length), size: v[k]!, lineHeight: v[`${k}--line-height`] ?? '', weight: v[`${k}--font-weight`] ?? '400' }));
  return {
    type,
    spacing: pick(/^--spacing(-(?!icon)[\w-]+)?$/),
    radius: pick(/^--radius-/),
    border: pick(/^--border-width-/),
    elevation: pick(/^--shadow-/),
    icon: pick(/^--spacing-icon/),
  };
}

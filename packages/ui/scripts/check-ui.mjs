// The UI rules as a script (docs/ui/CHANGE_WORKFLOW.md). It reads the source of EVERY file under packages/ui/src
// (and its stylesheets, and the window colours of the desktop shell) and exits non-zero, naming the file, the line and
// the rule, when one breaks the rules. No judgment, no browser.
//
//   node packages/ui/scripts/check-ui.mjs                      the whole tree, less the named exemptions
//   node packages/ui/scripts/check-ui.mjs --screen <file>...   check files as screens (an exempt file, while you move it)
//
// New UI in Nakama is built from packages/kit only. A file may hold layout and plain text; anything with a look of its
// own is a kit component, and a missing one goes into the kit first. A file that cannot pass yet is on EXEMPT below,
// with its reason; once it passes, the check fails until it is taken off the list, so the list only shrinks.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const UI = resolve(SRC, '..');
const REPO = resolve(UI, '..', '..');

/** The app's frame: it may place the kit's frame components (the nav, the page, the banner, the bell). Every other
 *  .tsx file is a screen or a part of one, and sits inside shell/AppPage.tsx. */
export const SHELL = ['shell/', 'components/Layout.tsx'];

// The reasons a file is still exempt. Each names what has to happen for the file to come off the list.
const ENGINE_PANEL = "the engine's territory (avatar/**): an engine panel; its move to the kit is the engine's work";
const SCENE_COLOUR = "the engine's territory (avatar/**): three.js scene colours (lights, sky, materials) are scene data, not UI colour";
const STUDIO = 'Companion Studio kept its layout in the UI swap (the theme and primitives only); its rebuild on the kit comes later';
const OPEN_CLI = 'Open CLI kept its layout in the UI swap (the theme and primitives only); its rebuild on the kit comes later';
const PERSONA_EDITOR = "the persona editor and its parts were renamed onto the theme in the swap, not rebuilt; they leave with the editor's rebuild (Field.tsx's old form parts go with their last user)";
const FIRST_RUN = 'the first run (onboarding) was renamed onto the theme in the swap, not rebuilt; its art and motion sit in onboarding.css';
const OLD_PANEL = 'a Settings panel drawn by an old component outside pages/settings, not rebuilt in the swap; it leaves with a Settings card';
const OVERLAY = "a surface drawn into OBS or a transparent desktop window (the stream's overlays): positions, fades and the streamer's chosen colours are per-frame data in inline styles";
const TALK_BUBBLE = "the talk box's headerless bubble and its field that grows to five lines: the kit has no headerless panel and no growing text field yet; this file draws both with the kit's own tokens and leaves when the kit gains them";
const GROUPED_SELECT = "needs a choice list in groups (optgroup): the kit's Select gains groups first";

/** Files under packages/ui/src that cannot pass the rules yet, each with its reason. Exact paths only, never a folder:
 *  a new file is checked from its first line. Keep it short; take a file off the moment it passes (the check says so). */
export const EXEMPT = {
  'avatar/speech/VoicePanel.tsx': ENGINE_PANEL,
  'avatar/atmospheres.ts': SCENE_COLOUR,
  'avatar/renderer/renderer.ts': SCENE_COLOUR,
  'avatar/companion/v2/shape.ts': SCENE_COLOUR,
  'pages/companions/CompanionStudio.tsx': STUDIO,
  'pages/companions/CompanionPicker.tsx': STUDIO,
  'pages/companions/FacecamFrame.tsx': STUDIO,
  'pages/companions/FrameZoomBar.tsx': STUDIO,
  'pages/companions/LiveInObsBanner.tsx': STUDIO,
  'pages/companions/LoadingOverlay.tsx': STUDIO,
  'pages/companions/ObsPreview.tsx': STUDIO,
  'pages/companions/ObsSources.tsx': STUDIO,
  'pages/companions/StudioStrip.tsx': STUDIO,
  'pages/companions/tabs/ObsTab.tsx': STUDIO,
  'pages/PersonaCli.tsx': OPEN_CLI,
  'pages/PersonaCanary.tsx': OPEN_CLI,
  'components/LifecyclePanel.tsx': OPEN_CLI,
  'components/RawOutputPane.tsx': OPEN_CLI,
  'components/ConversationTalk.tsx': OPEN_CLI,
  'pages/PersonaEditor.tsx': PERSONA_EDITOR,
  'components/ClaudeMdEditor.tsx': PERSONA_EDITOR,
  'components/CliPicker.tsx': PERSONA_EDITOR,
  'components/PersonaAgentSection.tsx': PERSONA_EDITOR,
  'components/TestVoice.tsx': PERSONA_EDITOR,
  'components/Field.tsx': PERSONA_EDITOR,
  'pages/ChatOverlaySettings.tsx': PERSONA_EDITOR,
  'components/VoicePicker.tsx': GROUPED_SELECT,
  'components/CompanionCliPanel.tsx': OLD_PANEL,
  'components/VoiceTierPanel.tsx': OLD_PANEL,
  'onboarding/WhisperIntro.tsx': FIRST_RUN,
  'onboarding/streamer/ChatStep.tsx': FIRST_RUN,
  'onboarding/streamer/ObsCheck.tsx': FIRST_RUN,
  'onboarding/streamer/ObsStep.tsx': FIRST_RUN,
  'onboarding/streamer/StageStep.tsx': FIRST_RUN,
  'onboarding/streamer/StepFooter.tsx': FIRST_RUN,
  'onboarding/streamer/StreamerSetup.tsx': FIRST_RUN,
  'pages/AvatarOverlay.tsx': OVERLAY,
  'pages/ChatOverlay.tsx': OVERLAY,
  'pages/chatOverlayColors.ts': OVERLAY,
  'pages/chatOverlay.css': OVERLAY,
  'pages/DesktopPresenter.tsx': OVERLAY,
  'pages/replyPanel/ReplyPanelHost.tsx': OVERLAY,
  'pages/talkBox/TalkBubble.tsx': TALK_BUBBLE,
  'pages/chatWindow/ChatWindowPage.tsx': OVERLAY,
  'pages/chatWindow/DeskLineFeed.tsx': OVERLAY,
  'pages/chatWindow/SpokenStrip.tsx': OVERLAY,
};

/** The six primitives the kit took over from the app. The app keeps no copy. */
export const KIT_OWNED = ['Btn', 'icons', 'StatusDot', 'Segmented', 'Collapsible', 'ProBadge'];

/** The kit components that make a screen's frame. Only the shell places them. */
const FRAME = ['Page', 'PageHeader', 'ActionBanner', 'NotificationBell', 'NotificationDrawer', 'NavRail'];

// ── What a file may write ───────────────────────────────────────────────────────────────────────────────────────

/** Text a screen writes itself takes one type role and one ink (or status) role, and may be aligned. */
const TEXT = /^text-(?:page-title|section|card-title|body|caption|eyebrow|badge|mono|ink|ink-muted|ok|attention|action|info|accent|left|center|right)$/;
/** Utilities that give an element a look. On a screen they mean a kit component is missing. */
const DECORATION = /^(?:bg|border|rounded|shadow|ring|outline|divide|from|via|to|fill|stroke|accent|decoration|opacity|backdrop|blur)(?:-|$)/;
/** The same, wherever a class list is kept in a plain string (a constant, a table), not only in className. */
const DECORATION_ANYWHERE = /^(?:bg|border|rounded|shadow|ring|outline|divide)-[a-z0-9[]/;
const PALETTE = /(?:^|-)(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:\/\d+)?$|-(?:white|black)(?:\/\d+)?$/;
const OLD_NAME = /nakama-(?:bg|panel|border|text|muted|accent|ok|warn|err)/;
/** A colour written out: hex, a colour function (the CSS Color 4 and 5 forms too), or URL-encoded hex in a data URL. */
const HEX = String.raw`#[\da-f]{3,8}\b`;
const COLOUR_FN = String.raw`\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(`;
const URL_HEX = String.raw`%23[\da-f]{3,8}\b`;
const COLOUR_LITERAL = new RegExp(`${HEX}|${COLOUR_FN}|${URL_HEX}`, 'i');
/** The CSS named colours. One counts only as a whole value or a whole string, so a name that merely contains one
 *  (red-pulse, tomato-box) is no colour. */
const NAMED_COLOURS = new Set(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick
floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred
indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue
lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy
oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru
pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna
silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
whitesmoke yellow yellowgreen`.split(/\s+/));
const bareValue = (text) => text.trim().replace(/\s*!important$/i, '');
const isNamedColour = (text) => NAMED_COLOURS.has(bareValue(text).toLowerCase());
/** In code, a whole-string colour name is a colour only in a colour's place: the value of a name or key that says
 *  colour or a painted property (badgeColour = 'white', fill: 'tomato'). The same word as an id or a label ('purple'
 *  the theme, 'snow' the ground) is no colour. */
const COLOUR_SLOT = /(?:colou?r|background|\bbg|fill|stroke|tint|shade|ink|border|outline|shadow)\w*['"]?\s*[:=]\s*$/i;
/** Elements with a browser look of their own, or that draw: each has a kit component (or needs one added). */
const RAW_ELEMENT = /<(button|input|select|textarea|a|img|svg|table|h1)(?=[\s>/])/g;
/** A value in braces that names a path (dataDir, view.root, entry.path, logFolder(dataDir)), put on screen as it is.
 *  A path is said through lib/displayPath.ts (displayPath, or a show… helper built on it), never raw: the ruling of
 *  2026-11-17, no home folder or user name on screen. */
const PATH_NAME = /(?:^|[a-z])(?:Dir|Path|Folder|Root|File|Cwd|Home)$|^(?:dir|path|folder|root|file|cwd|location|home)$/;
const SAYS_PATH = /^(?:displayPath|show\w*|lastSegment)$/;

/** Every braced JSX expression (a child, or a prop value): its text, trimmed, and where its brace is. One holding JSX
 *  or a function is a container: its own inner braces are read instead. */
function jsxExpressions(source) {
  const out = [];
  for (let i = source.indexOf('{'); i >= 0; i = source.indexOf('{', i + 1)) {
    const before = source.slice(Math.max(0, i - 40), i);
    if (!/(?:[>}]\s*|[\w-]=)$/.test(before) || /=>\s*$/.test(before) || /\b(?:key|className|style)=$/.test(before)) continue;
    let depth = 0;
    let end = i;
    for (; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}' && (depth -= 1) === 0) break;
    }
    const text = source.slice(i + 1, end).trim();
    if (/=>|<[A-Za-z>]/.test(text) || text.startsWith('...')) continue;
    out.push({ text, index: i });
  }
  return out;
}

/** Blank a said-through call (`displayPath(…)`, `show…(…)`, `lastSegment(…)`) and every `[…]` key, nesting kept. */
function withoutSaid(text) {
  let out = text;
  for (const m of [...text.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)].reverse()) {
    if (!SAYS_PATH.test(m[1])) continue;
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < out.length; end += 1) {
      if (out[end] === '(') depth += 1;
      else if (out[end] === ')' && (depth -= 1) === 0) break;
    }
    out = out.slice(0, m.index) + ' '.repeat(end + 1 - m.index) + out.slice(end + 1);
  }
  return out.replace(/\[[^\]]*\]/g, (k) => ' '.repeat(k.length));
}

/** The names an expression puts on screen, each as its member chain: quoted words and a template's text left out (the
 *  template's ${…} kept), said-through calls and keys blanked, and a name that is only tested or compared (`x ?`,
 *  `x &&`, `a === b`, `!x`) or called (`f(`) skipped; a call's arguments are still read. */
function shownNames(text) {
  const code = withoutSaid(text
    .replace(/`([^`]*)`/g, (_, body) => [...body.matchAll(/\$\{([^}]*)\}/g)].map((h) => h[1]).join(' '))
    .replace(/'[^'\n]*'|"[^"\n]*"/g, ' '));
  const out = [];
  for (const m of code.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*/g)) {
    const after = code.slice(m.index + m[0].length).trimStart();
    const before = code.slice(0, m.index).trimEnd();
    if (/^(?:\((?!\))|\?(?![?.])|&&|===|!==|==|!=)/.test(after) || /(?:===|!==|==|!=|!)$/.test(before)) continue;
    const name = m[0].split(/\??\./).pop();
    if (!SAYS_PATH.test(name)) out.push(name); // a said-through helper handed on as a prop (show={showFolder}) is no path
  }
  return out;
}

function classRule(cls) {
  const core = cls.split(':').pop(); // the utility itself, past any breakpoint or state prefix
  if (PALETTE.test(core) || OLD_NAME.test(core)) return 'a hardcoded colour: use a kit component, which names a colour role';
  if (DECORATION.test(core)) return 'styling on a screen: a fill, border, radius, shadow or ring belongs to a kit component';
  if (core.startsWith('text-') && !TEXT.test(core)) return 'a raw text size or colour: use a type role (text-body, text-caption...) and an ink role';
  if (core.startsWith('font-') && core !== 'font-medium' && core !== 'font-mono') return 'a raw font weight: the type role carries the weight';
  if (/\[.*\]/.test(core)) return 'an arbitrary value: use the spacing and size scales';
  return null;
}

// ── Reading a file ──────────────────────────────────────────────────────────────────────────────────────────────

/** The source with comments blanked out (line numbers kept), so prose in a comment is never read as code. */
function withoutComments(source) {
  const blank = (text) => text.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, (all, lead) => lead + blank(all.slice(lead.length)));
}

const lineAt = (source, index) => source.slice(0, index).split('\n').length;

/** Every string literal inside [from, to): its text and where it starts. */
function strings(source, from, to) {
  const out = [];
  const re = /'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g;
  re.lastIndex = from;
  for (let m = re.exec(source); m && m.index < to; m = re.exec(source)) {
    out.push({ text: m[1] ?? m[2] ?? m[3] ?? '', index: m.index });
    // A template literal's ${…} is code: the quoted strings inside it are class lists and words like any other.
    if (m[3] !== undefined) {
      for (const hole of m[3].matchAll(/\$\{([^}]*)\}/g)) {
        const at = m.index + 1 + hole.index + 2;
        for (const inner of hole[1].matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)) out.push({ text: inner[1] ?? inner[2] ?? '', index: at + inner.index });
      }
    }
  }
  return out;
}

/** The class lists a file passes to className, each with its place in the file. */
function classNameStrings(source) {
  const out = [];
  for (const m of source.matchAll(/className=/g)) {
    const start = m.index + m[0].length;
    if (source[start] === '"') {
      const end = source.indexOf('"', start + 1);
      out.push({ text: source.slice(start + 1, end), index: start });
    } else if (source[start] === '{') {
      let depth = 0;
      let end = start;
      for (; end < source.length; end += 1) {
        if (source[end] === '{') depth += 1;
        else if (source[end] === '}' && (depth -= 1) === 0) break;
      }
      out.push(...strings(source, start, end));
    }
  }
  return out;
}

const words = (text) => text.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/).filter(Boolean);

/** The names a file imports from the kit (type-only names included: a screen has no use for a frame's type either). */
function kitImports(source) {
  const names = [];
  for (const m of source.matchAll(/import\s+\*\s+as\s+([\w$]+)\s+from\s+['"]@nakama\/kit['"]/g)) names.push(`* as ${m[1]}`);
  for (const m of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]@nakama\/kit['"]/g)) {
    names.push(...m[1].split(',').map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]).filter(Boolean));
  }
  return names;
}

// ── The rules ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A file's offences. `kind` is 'shell', 'screen', or 'helper': a .ts file gets the string rules only, since it holds
 *  no JSX (a generic such as Array<a> is no element, and `Promise<T> {` is no braced JSX expression). */
export function checkSource(raw, kind = 'screen') {
  const source = withoutComments(raw);
  const found = [];
  const add = (index, what, rule) => found.push({ line: lineAt(source, index), what, rule });
  const helper = kind === 'helper';

  const inClassName = helper ? [] : classNameStrings(source);
  for (const { text, index } of inClassName) {
    for (const cls of words(text)) {
      const rule = classRule(cls);
      if (rule) add(index, cls, rule);
    }
  }
  // A class list kept outside className (a constant, a lookup table) is still a class list.
  const seen = new Set(inClassName.map((s) => s.index));
  for (const { text, index } of strings(source, 0, source.length)) {
    if (seen.has(index)) continue;
    for (const cls of words(text)) {
      const core = cls.split(':').pop();
      if (DECORATION_ANYWHERE.test(core) || PALETTE.test(core) || OLD_NAME.test(core)) add(index, cls, classRule(cls) ?? 'styling kept in a string: it belongs to a kit component');
    }
    if (COLOUR_LITERAL.test(text)) add(index, text.match(COLOUR_LITERAL)[0], 'a hardcoded colour: colours live in the kit themes only');
    else if (isNamedColour(text) && COLOUR_SLOT.test(source.slice(source.lastIndexOf('\n', index) + 1, index))) {
      add(index, text, 'a hardcoded colour: colours live in the kit themes only');
    }
  }
  if (!helper) {
    for (const m of source.matchAll(/style=\{/g)) add(m.index, 'style={', 'an inline style: use the scales, or add what is missing to the kit');
    for (const m of source.matchAll(RAW_ELEMENT)) {
      add(m.index, `<${m[1]}>`, `a raw <${m[1]}> on a screen: use the kit component for it, or add one to the kit first`);
    }
  }
  // Only what JSX puts on screen, a child or a prop value (name={…}), never an object: any name in it that says a path.
  // A .ts helper holds no JSX, so it is skipped (a generic return type, `Promise<T> {`, would read as one).
  for (const { text, index } of helper ? [] : jsxExpressions(source)) {
    if (shownNames(text).some((n) => PATH_NAME.test(n))) {
      add(index, text, 'a path on screen as it is: say it through lib/displayPath.ts (displayPath or a show… helper)');
    }
  }
  if (kind === 'screen') {
    const frame = kitImports(source).filter((n) => FRAME.includes(n) || n.startsWith('* as '));
    if (frame.length) add(source.indexOf('@nakama/kit'), frame.join(', '), 'a screen placing its own frame: wrap the screen in shell/AppPage.tsx, which places the header, the one banner and the bell');
  }
  return found;
}

/** An adapter is a pure function of data: no React, no store, no network, no browser. */
export function checkAdapter(raw) {
  const source = withoutComments(raw);
  const found = [];
  const add = (index, what, rule) => found.push({ line: lineAt(source, index), what, rule });
  for (const m of source.matchAll(/import\s+(type\s+)?[^;]*?from\s+'([^']+)'/g)) {
    const [, typeOnly, from] = m;
    if (typeOnly) continue;
    if (from === 'react' || from === 'react-dom' || from === 'zustand' || from === 'react-router-dom') add(m.index, from, 'an adapter imports no UI or state library');
    else if (/\/(?:store|hooks)\//.test(from)) add(m.index, from, 'an adapter reads no store or hook: the screen reads it and passes the value in (a type may be imported with `import type`)');
    else if (/\.tsx$/.test(from)) add(m.index, from, 'an adapter imports no component');
  }
  // Uses, not mentions: a sentence that names a WebSocket password is words for the person, not a call.
  for (const m of source.matchAll(/\b(fetch)\s*\(|\bnew\s+(WebSocket|EventSource|XMLHttpRequest)\b|\b(localStorage|sessionStorage|document|window|navigator)\./g)) {
    add(m.index, m[1] ?? m[2] ?? m[3], 'an adapter makes no call and touches no browser object');
  }
  return found;
}

/** One declaration: a property after `{` or `;` (or the file's start), and its value up to `;` or `}`. A selector
 *  (`#add {`, `a:hover #fade {`) ends in `{`, so it is never read as a value. */
const DECLARATION = /(?:^|[{;])\s*(?:--[\w-]+|[a-z][\w-]*)\s*:([^;{}]*)(?=[;}]|$)/gi;
/** Inside one value: hex, a colour function, URL-encoded hex in a url(), or white or black anywhere in it. */
const VALUE_COLOUR = new RegExp(String.raw`${HEX}|${COLOUR_FN}|url\([^)]*?(${URL_HEX})|\b(white|black)\b`, 'gi');

/** A stylesheet's offences: a colour written as a declaration's value (hex, rgb(), hsl(), oklch(), lab(), lch(), hwb(),
 *  color(), %23 hex in a url(), white, black, or a named colour as the whole value). Colours live in the kit's themes;
 *  a stylesheet names a theme variable (var(--c-…)), mixed with color-mix() for a glow or a veil. */
export function checkStyle(raw) {
  const source = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const found = [];
  const rule = 'a hardcoded colour: use a kit theme variable (var(--c-…)), mixed with color-mix() if it needs to be softer';
  for (const d of source.matchAll(DECLARATION)) {
    const value = d[1];
    const at = d.index + d[0].length - value.length;
    const hits = [...value.matchAll(VALUE_COLOUR)];
    for (const m of hits) found.push({ line: lineAt(source, at + m.index), what: m[1] ?? m[2] ?? m[0], rule });
    if (!hits.length && isNamedColour(value)) found.push({ line: lineAt(source, at), what: bareValue(value), rule });
  }
  return found;
}

/** The desktop shell's window colour and the page's theme colour are the kit's dark ground (--c-bg in
 *  packages/kit/src/theme/themes/dark.css): JSON takes no comment, so this check is what ties them to the token. */
export function checkShellColours({ dark, conf, html }) {
  const bg = /--c-bg:\s*(#[\da-f]{3,8})/i.exec(dark)?.[1]?.toLowerCase();
  if (!bg) return [{ file: 'packages/kit/src/theme/themes/dark.css', line: 0, what: '--c-bg', rule: 'the dark theme sets no --c-bg' }];
  const found = [];
  for (const [file, text] of Object.entries(conf)) {
    for (const m of text.matchAll(/"backgroundColor"\s*:\s*"([^"]*)"/g)) {
      if (m[1].toLowerCase() !== bg) found.push({ file, line: lineAt(text, m.index), what: m[1], rule: `the window colour is the kit's dark --c-bg (${bg})` });
    }
  }
  for (const m of html.matchAll(/<meta name="theme-color" content="([^"]*)"/g)) {
    if (m[1].toLowerCase() !== bg) found.push({ file: 'packages/ui/index.html', line: lineAt(html, m.index), what: m[1], rule: `the theme colour is the kit's dark --c-bg (${bg})` });
  }
  return found;
}

// ── Running it ──────────────────────────────────────────────────────────────────────────────────────────────────

const walk = (p) => (statSync(p).isDirectory() ? readdirSync(p).flatMap((n) => walk(join(p, n))) : [p]);
const shown = (p) => relative(REPO, p).split(sep).join('/');
const relSrc = (p) => relative(SRC, p).split(sep).join('/');
const isScreenFile = (p) => /\.tsx$/.test(p) && !/\.test\.tsx$/.test(p);
/** A file the rules read: a .tsx, a .ts or a .css under src, never a test, a test kit or a declaration. */
export const isCheckedFile = (p) => /\.(?:tsx?|css)$/.test(p) && !/\.test\.tsx?$/.test(p) && !/\.d\.ts$/.test(p) && !/(?:^|[/\\])testkit[/\\]|\.testkit\.ts$/.test(p);

/** What a file is, by its path under src: 'style', 'helper' (.ts), 'shell' (the app's frame) or 'screen'. */
export const kindOf = (rel) => (/\.css$/.test(rel) ? 'style'
  : /\.ts$/.test(rel) ? 'helper'
  : SHELL.some((s) => (s.endsWith('/') ? rel.startsWith(s) : rel === s)) ? 'shell'
  : 'screen');

const KIT_COPY = new RegExp(`from '[./a-zA-Z]*/(${KIT_OWNED.join('|')})\\.tsx'`);

/** One file's offences by every rule that reads it, any exemption aside. `rel` is its path under packages/ui/src. */
export function offences(rel, source) {
  const kind = kindOf(rel);
  const found = kind === 'style' ? checkStyle(source) : checkSource(source, kind);
  if (rel.startsWith('adapters/')) {
    if (kind === 'screen') found.push({ line: 0, what: '.tsx', rule: 'an adapter is a .ts file of pure functions, never a component' });
    else if (kind === 'helper') found.push(...checkAdapter(source));
  }
  const copy = kind === 'style' ? null : KIT_COPY.exec(source);
  if (copy) found.push({ line: lineAt(source, copy.index), what: copy[1], rule: 'import this primitive from @nakama/kit, not from a local file' });
  return found;
}

/** The offences in a set of files ({ rel, source }), every file on `exempt` left out; an exempt file that passes now
 *  is reported, so it comes off the list. */
export function checkFiles(files, exempt = EXEMPT) {
  const problems = [];
  for (const { rel, source } of files) {
    const found = offences(rel, source);
    const file = `packages/ui/src/${rel}`;
    if (Object.hasOwn(exempt, rel)) {
      if (found.length === 0) problems.push({ file, line: 0, what: rel, rule: 'exempt, but it passes now: take it off EXEMPT in scripts/check-ui.mjs' });
    } else {
      problems.push(...found.map((o) => ({ file, ...o })));
    }
  }
  return problems;
}

/** The tree as the rules read it: every checked file under src, with its source. */
export function uiFiles() {
  return walk(SRC).filter(isCheckedFile).map((p) => ({ rel: relSrc(p), source: readFileSync(p, 'utf8') }));
}

/** Every offence in the whole tree, each exemption that no longer holds, a kit-owned primitive copied back, and the
 *  shell's window colours. An empty list is a pass. */
export function checkUi(files = uiFiles()) {
  const problems = checkFiles(files);
  const present = new Set(files.map((f) => f.rel));
  for (const rel of Object.keys(EXEMPT)) {
    if (!present.has(rel)) problems.push({ file: `packages/ui/src/${rel}`, line: 0, what: rel, rule: 'listed in EXEMPT but not found: take it off the list in scripts/check-ui.mjs' });
  }
  for (const name of KIT_OWNED) {
    const copy = join(SRC, 'components', `${name}.tsx`);
    if (existsSync(copy)) problems.push({ file: shown(copy), line: 0, what: name, rule: 'this primitive lives in the kit: import it from @nakama/kit and delete the copy' });
  }
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
  const conf = Object.fromEntries(['tauri.conf.json', 'tauri.offline.conf.json']
    .map((f) => [`src-tauri/${f}`, read(join(REPO, 'src-tauri', f))])
    .filter(([, text]) => text));
  const dark = read(join(REPO, 'packages', 'kit', 'src', 'theme', 'themes', 'dark.css'));
  problems.push(...checkShellColours({ dark, conf, html: read(join(UI, 'index.html')) }));
  return problems;
}

export const format = (p) => `${p.file}${p.line ? `:${p.line}` : ''}  ${p.what}\n    ${p.rule}`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const at = process.argv.indexOf('--screen');
  let problems;
  let scope;
  if (at >= 0) {
    const files = process.argv.slice(at + 1).flatMap((p) => walk(resolve(p)).filter(isScreenFile));
    if (files.length === 0) {
      console.error('check-ui: --screen needs at least one .tsx file or a folder holding some');
      process.exit(2);
    }
    problems = files.flatMap((file) => checkSource(readFileSync(file, 'utf8'), 'screen').map((o) => ({ file: shown(file), ...o })));
    scope = 'the given files, as screens';
  } else {
    const files = uiFiles();
    problems = checkUi(files);
    scope = `${files.length} files under packages/ui/src, ${Object.keys(EXEMPT).length} exempt; the shell's window colours`;
  }
  if (problems.length) {
    console.error(problems.map(format).join('\n'));
    console.error(`\ncheck-ui: ${problems.length} problem${problems.length === 1 ? '' : 's'}. The rules and what to do instead: docs/ui/CHANGE_WORKFLOW.md`);
    process.exit(1);
  }
  console.log(`check-ui: pass (${scope})`);
}

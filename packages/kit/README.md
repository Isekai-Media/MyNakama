# @nakama/kit

Nakama's own component kit: one component for each kind of status, card, banner, list and control, and a gallery
page to see and try them. **The app builds its screens from the kit, and from nothing else.** A UI change is drafted
here first, in the gallery, and a screen adopts it after.

| To know | Read |
|---|---|
| What things look like and the rules each component follows (type, spacing, colour roles, card anatomy) | [SPEC.md](SPEC.md) |
| How the app is put together from the kit (the frame, the adapters, the screens) | [docs/ui/ARCHITECTURE.md](../../docs/ui/ARCHITECTURE.md) |
| How to change a screen, step by step, with the commands and what counts as passing | [docs/ui/CHANGE_WORKFLOW.md](../../docs/ui/CHANGE_WORKFLOW.md) |

## Text rules (read this first)

Every piece of text in the app takes ONE of these seven roles. A role is one class carrying its size, line height,
weight and colour together (`src/theme/text.css`, pinned by `test/textRules.test.ts`). Its colour is a theme
variable, so it matches in every theme. Write the role and nothing else for that text: no extra `text-*`,
`font-*` or colour class beside it. A parent always reads louder than its child, in the table's order.

| Role | Class | Size / weight | Colour | Use it for |
|---|---|---|---|---|
| Page title | `type-page-title` | 1.75rem / 700 | accent | the one title of a page, or of the note being read |
| Section header | `type-section` | 1.125rem / 600 | text | what a group on the page is (Locked core, About you) |
| Sub-header | `type-subheader` | 0.9375rem / 600 | text | a header inside a section (Movement, Talking) |
| Body | `type-body` | 0.875rem / 400 | text | sentences, lines, list items |
| Hint | `type-hint` | 0.75rem / 400 | muted | the description under a header, a count, a quiet aside |
| Warning | `type-warning` | 0.75rem / 500 | warn | worth a look; nothing is blocked |
| Code | `type-code` | 0.8125rem / 400, mono | muted | anything that is not prose: a command, a skill row, a file name, a code block |

- A child sits indented under its parent (`pl-4`), and a header, its hint and its list are spaced evenly (`gap-2`).
- Who said a line, read back: `text-speaker-companion` (the companion) and `text-speaker-person` (the user or a
  viewer). Both come from the theme.
- An error stays a kit component's (or `text-action`). The rules do not replace a kit component's own text.
- The Memory section and the note readers follow these rules today. The rest of the app moves onto them later.
  Until then, a screen that is not yet moved keeps its `text-body text-ink` pairs.

## Run the gallery

```sh
pnpm install
pnpm --filter @nakama/kit gallery     # http://127.0.0.1:6106 (NAKAMA_KIT_PORT to change it)
```

Component groups are on the left. Each group folds (the gallery remembers which you closed), and its name opens
the group's overview: what it is for, when to use which component, its rules and what to avoid. Each page shows
its purpose in one sentence, then the component in its states (idle, active, warning, error, empty,
loading, where they apply). The mock screens are at the bottom: Overview, Personas, Streamer. The button at the top
right switches the theme. A page's address is `#/<page id>`; add `?theme=light` to open in a theme.

Checks: `pnpm --filter @nakama/kit typecheck` and `pnpm --filter @nakama/kit test`.

## Add a component

1. Check the gallery first: if a component already does the job, add a prop for the new variant. One component per
   kind, never a second one for a look.
2. Make `src/components/<Name>.tsx`. Data comes in through props only, typed in the file. When Nakama already has
   the shape (see SPEC.md, Adoption notes), name the fields as Nakama does.
3. Use tokens only: the role colours (`bg-surface`, `text-ink-muted`, `border-line`, `bg-action/10`...), the type
   scale (`text-body`...), the spacing and radius scales. No hex, no `rgb()`, no px, no theme names.
4. Export it from `src/index.ts`.
5. Add its page to `gallery/registry.tsx`, with every state it has, and name it in the entry's `kit` list.
   Add its purpose line under its group's **Pages** in SPEC.md (Gallery groups), and any rule it brings. The
   gallery renders those words from the spec; it never keeps a copy.
6. Add its row to SPEC.md's Adoption notes: the Nakama type it mirrors and what it replaces in the app.
7. Run the checks. `test/docs.test.ts` fails if a page has no purpose line or a group no overview.
   `test/purity.test.ts` fails if a component is not exported, has no gallery page, names a colour,
   or imports anything outside this package.

A change to a component that already exists is steps 3, 5 (a new state on its page), the rule in SPEC.md if it
brings one, and 7.

## Add a theme

One token file and one line:

1. Copy `src/theme/themes/dark.css` to `src/theme/themes/<name>.css`. Change its header
   (`/* @theme <name> | <Label> | <what it is> */`), its selector (`[data-theme="<name>"]`, without `:root`) and its
   values. Keep every variable.
2. Add `@import "./<name>.css";` to `src/theme/themes/index.css`.

The gallery's switch and token pages pick it up from those two files. `test/tokens.test.ts` checks it sets every
variable. For the app to offer it, add it to the list in `packages/ui/src/lib/theme.ts`.

## Rules

- The kit stands alone: it imports nothing from the Nakama daemon, contracts or app (a test pins this).
- Components hold no app state and make no calls; a screen passes data in and handles the callbacks. A component
  may keep its own small view state (a drawer open or shut, a section folded).
- A component's look is the component's. A screen never restyles one: a new look is a prop here. `className`, where
  a component takes it, is only for where the component sits in a screen's grid (a column span).
- Companion pictures come from `src/art/companions.ts` by companion id, and Nakama's mark from `src/art/brand.ts`;
  components never bake in art.

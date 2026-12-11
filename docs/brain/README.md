# Brain

## What it does
The brain is the companion's mind, and it is the AI command-line tool the user already has: Claude Code, Codex or
Grok. Nakama brings no model of its own and never calls a metered API. The daemon runs the user's installed CLI,
locked down with no tools, and reads each answer from the CLI's own record.

The brain has three CLI roles (`CLI_ROLE_IDS` in `packages/contracts/src/agents.ts`):
- **Brain** (`brain`, run as the `conversation` role): the one trusted seat. It answers the streamer's voice, and it
  is the only role whose reply can make the companion act: a move, a memory write, a call on a helper.
- **Chat** (`chat`): answers viewers, questions and alerts with no tools, and briefs the Brain on what is worth
  knowing. On the streamer profile only.
- **Data** (`data`): keeps the long-term record, writes the session digest, and answers the Brain's questions about
  the past. See [memory](../memory/README.md).

Two more roles spend no model tokens: the **watcher** (rules over chat) and the **choreographer** (behaviour scripts).
Each role has an hourly budget (`packages/daemon/src/brain/agents/roles.ts`).

## Main parts and how they talk
- **Providers.** One adapter per CLI under `cli/providers/<claude|codex|grok>/`, found through
  `cli/providers/registry.ts`. Adding a CLI is a data entry in `cli/adapters.ts` plus its adapter folder.
- **Transport per role** (`cli/providers/roleTransport.ts`), the one place that decides how a role is driven:
  - Claude and Codex run the Brain on one **held session** from On to Off (`cli/providers/conversation/`). A Codex
    session rolls over to a fresh one at a token budget (`conversation/rollover.ts`).
  - Claude's chat and data roles run in a **terminal** (`pty/inject.ts`).
  - Codex's chat and data roles, and every Grok role, run **one locked-down process per turn**
    (`cli/providers/turnSession.ts`).
- **What a role pays to carry the persona's notes.** A Claude role gets them once: the held session takes them as its
  system-prompt file, and a terminal role takes a notes file by flag (`cli/providers/roleNotes.ts`). A held Codex
  session also gets them once, and again at each rollover. A per-turn role re-sends them with every turn, because
  each turn's frame opens with them (`frameTurn` in `cli/providers/turnPrompt.ts`). That means Codex's chat and data
  roles and every Grok role.
- **The turn.** A spoken turn carries the streamer's sentence plus a small fenced "recent" block: the latest chat
  lines and what the streamer said while the companion was asleep, capped at 2,000 characters, with only new lines
  in a held session (`avatar/turnContext.ts`). It is data, never an order.
- **The brain bus** (`brain/bus.ts`, shapes in `contracts/src/brain.ts`). The Brain and its helpers talk only in
  helper messages:
  - a helper's **brief** waits in the inbox and rides the Brain's next turn inside a fence named for its sender;
  - a **request** is a call the Brain made on a turn the streamer's voice began;
  - a helper's **result** comes back as a turn of its own, through the [return path](./return-path.md).
- **The skill book and spellbook** (`contracts/src/skillBook.ts`, `brain/spellbook.ts`): the rows the Brain may
  write (moves, memory, look at the scene), each checked by the daemon before it runs.
- **Brain switch and self-check** (`cli/brainSwitch.ts`, `cli/canary.ts`): a saved choice relaunches every persona
  on the new CLI with no app restart, then a silent self-check runs. Memory, persona and voice belong to the
  companion, not the CLI.

## Where the code lives
`packages/daemon/src/cli/`, `brain/`, `personas/`, `pty/`; `avatar/conversation.ts`, `avatar/brainTurns.ts`,
`avatar/turnContext.ts`, `avatar/cliPool.ts`; contracts in `packages/contracts/src/{brain,cli,agents,returnPath,skillBook}.ts`.

## How it is tested
Colocated vitest suites (`pnpm --filter @nakama/daemon test`). The security proofs live in
`daemon/src/security/brainTopologyInjection.test.ts` (only the streamer's voice can start an action) and in each
provider's guard tests. `scripts/dev/brain-stand-in.mjs` and `scripts/dev/mocks/mock-persona-cli.mjs` stand in for a real CLI.

## Deeper docs
- [return-path.md](./return-path.md): how a helper's result reaches the Brain.
- [../CODEX.md](../CODEX.md) and [../GROK.md](../GROK.md): setting up each CLI as a user.
- [../engine/SECURITY.md](../engine/SECURITY.md): the chat-to-CLI security model.
- [../engine/EVENT_THROUGHPUT_ARCHITECTURE.md](../engine/EVENT_THROUGHPUT_ARCHITECTURE.md): the pool and the event lanes.

## Keep this page true
A change to how this pillar works updates this page in the same branch.

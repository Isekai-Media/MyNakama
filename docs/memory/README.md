# Memory

## What it does
The companion remembers on the user's own PC, in plain files the user can read, edit and delete. Nothing is sent
anywhere. Memory is kept in four places, each with one writer:
- **Notes** (the second brain): Markdown under the knowledge root. By default that is `Documents/Nakama` for the
  standard data folder, or `<dataDir>/knowledge` for any other data folder (`knowledge/root.ts`). The notes are
  filed under **pillars**: folders listed in `Pillars.md`, with Mind, Body and Soul on a fresh install
  (`secondBrain/pillars.ts`, `DEFAULT_PILLARS` in `contracts/src/secondBrain.ts`). The user may rename or remove
  them.
- **The notebook**: `<dataDir>/notebook`, the Brain's own "remember this" notes and timed reminders
  (`notebook/`).
- **The record**: one SQLite file, written only by the daemon, that keeps what was said and when: chat, mic,
  alerts and the companion's lines (`record/store.ts`, `record/schema.ts`). No brain has a handle on it.
- **Viewers**: one small Markdown file per viewer, under `viewers/<platform>/`, named by a hash
  (`viewers/store.ts`).

## Main parts and how they talk
- **The recorder** (`record/recorder.ts`) listens on the daemon's event bus and saves every event to the record. It
  runs outside any CLI, so changing the brain changes nothing it writes. Sessions follow the stream's start and
  stop, or a persona's first On to its last Off (`record/session.ts`).
- **The Data Scientist** is the brain's `data` role ([brain](../brain/README.md)). Its jobs are queued one at a
  time (`secondBrain/jobs.ts`):
  - a notes job the Brain hands over on the user's word;
  - a pass over what is new, every ten minutes while the companion is On;
  - a session digest on a timer;
  - a session-end pass and a weekly pass.
  The two timers are set in Settings › General.
- **The gate** (`secondBrain/gate.ts`). The Data Scientist has no tools. It writes operation lines, and the gate
  checks each one against a short list of named shapes and applies it. A delete, a folder rename, or a change to a
  note the user asked about waits for the streamer's spoken yes (`secondBrain/theYes.ts`). A folder rename or delete
  also waits for the app's confirmation.
- **Learning** (`secondBrain/learn.ts`). The pass reads the record in order and never twice. Only the streamer's
  own mic sentences can grow the "About you" note. Notes a chat-fed turn touched are marked `source: stream`.
- **Reading back.** The Brain asks the Data Scientist (`memory/brainQuery.ts`); notes are searched through a
  full-text index (`memory/search.ts`, `secondBrain/notesIndex.ts`).

## Where the code lives
`packages/daemon/src/memory/` (with `secondBrain/`, `knowledge/`, `notebook/`, `record/`, `viewers/`); the app's
Memory and Notebook pages in `packages/ui/src/pages/{memory,memories,notebook}/`; contracts in
`packages/contracts/src/{secondBrain,memory,chatRecord}.ts`.

## How it is tested
Colocated vitest suites. Promise 3, "it remembers truthfully", is pinned by `secondBrain/learn.test.ts` and the
gate's tests. `secondBrain/timerBudget.test.ts` holds the Data Scientist's hourly budget.

## Deeper docs
[../PROMISES.md](../PROMISES.md) § 1 and § 3 (what may write "About you", and the yes rule).

## Keep this page true
A change to how this pillar works updates this page in the same branch.

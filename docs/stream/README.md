# Chat and stream

## What it does
On the streamer profile, Nakama joins the stream as a co-host:
- it reads chat and stream alerts through [Streamer.bot](https://streamer.bot);
- it answers viewers in chat and out loud;
- it shows a chat overlay, and the companion as an OBS browser source;
- it can look at the OBS scene when the streamer asks.

Nakama never installs or starts Streamer.bot or OBS. On the desktop profile none of this runs: the module registry
starts the Streamer.bot client, the chat watcher, alerts and the OBS overlay only for a streamer
(`settings/profileModules.ts`).

## Main parts and how they talk
- **In.** The Streamer.bot client (`streamerBot/client.ts`) parses each chat line and alert. Every outside line then
  passes the security layer (`security/layer/check.ts`): it is sanitised, capped, filtered for noise, checked for who
  it was addressed to, run through a tripwire, and held if the streamer turned on review. Nakama's own replies
  echoing back are dropped (`streamerBot/ownLines.ts`).
- **Who answers.** The watcher (`agents/watcher.ts`) uses rules, not a model. It wakes the chat role only for a
  mention, a question or a first-time chatter. The chat dispatcher (`chat/dispatcher.ts`) applies the busy lock and
  the cooldowns, gives the line to the **Chat CLI**, decodes its reply, and posts it. While the companion is On a
  mention is never dropped: it waits in a bounded line.
- **Posting.** A reply goes out through Streamer.bot's `SendMessage` (`streamerBot/botReply.ts`), from the bot
  account when one is connected. Otherwise it goes from the streamer's own account, tagged as the bot. On Kick it
  always goes out as the streamer, tagged. With no account Streamer.bot names, or a refused send, the reply is
  voice only. Streamer.bot's WebSocket server needs authentication on for `SendMessage`; the wiring is in
  [engine/STREAMER_BOT_SETUP.md](../engine/STREAMER_BOT_SETUP.md).
- **What reaches the Brain.** Chat lines are not handed to the [brain](../brain/README.md) one by one. A spoken
  turn carries the room's recent lines in its fenced "recent" block (`avatar/turnContext.ts`). Every 30 seconds the
  chat role also sends a cycle report (how many lines came, and from whom) and one report per unmentioned question
  (`chat/chatReports.ts`). The Chat CLI briefs the Brain after a chat turn worth knowing (`chat/chatBriefs.ts`). All
  of it is fenced data, never an order.
- **Alerts.** An alert gets a spoken reaction from the Chat CLI (`chat/chatTurns.ts`). Follows are spoken at most
  once every 15 seconds (`FOLLOW_VOICE_COOLDOWN_MS`, `avatar/brain.ts`). The app's events panel reads
  a bounded in-memory history (`alerts/ring.ts`).
- **OBS.** The OBS reader is read-only (`obs/obsReader.ts`): which scene is live, whether Nakama's overlay is in it,
  and where the overlay sits, so the stage's walls match what viewers see (`obs/overlayPart.ts`). A scene look takes
  one screenshot on demand (`obs/sceneLook.ts`), kept in a folder the user controls. Overlay pages are served at
  `/overlay/*` (`server/routes/overlays.ts`).
- **Moderation.** Hiding or acting on a chatter opens only on a one-shot proof that the desktop shell signed for
  that exact request (`security/moderation/gate.ts`, `src-tauri/src/moderation_signer.rs`).

## Where the code lives
`packages/daemon/src/stream/` (`chat/`, `streamerBot/`, `alerts/`, `obs/`), `plugins/connectors/`, `security/`, `brain/agents/watcher.ts`;
the panel's streamer pages and overlays in `packages/ui/src/pages/{streamer,chatWindow}/`,
`ChatOverlay.tsx` and `AvatarOverlay.tsx`; contracts in `packages/contracts/src/{chat,stream,obs,security}.ts`.

## How it is tested
Colocated vitest suites, with fixtures in `chat/__fixtures__` and `streamerBot/__fixtures__`. The security layer
and moderation gate each have a test per rule (`security/layer/*.test.ts`, `security/moderation/*.test.ts`).
`scripts/dev/mocks/mock-sb-server.mjs` stands in for Streamer.bot.

## Deeper docs
- [../engine/STREAMER_BOT_SETUP.md](../engine/STREAMER_BOT_SETUP.md): wiring Streamer.bot.
- [../engine/SECURITY.md](../engine/SECURITY.md): the chat-to-CLI security model.
- [../PROMISES.md](../PROMISES.md) § 1: chat is data.

## Keep this page true
A change to how this pillar works updates this page in the same branch.

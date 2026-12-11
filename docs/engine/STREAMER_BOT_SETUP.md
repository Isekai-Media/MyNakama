# Streamer.bot ↔ Nakama setup

Nakama talks to **Streamer.bot** over its WebSocket Server. SB acts as the
chat fan-in (Twitch + YouTube + Kick + others) AND the chat fan-out (one
"Reply" action per persona, sending the bot's message back to the right
platform). Nakama itself never connects to Twitch / YouTube / Kick
directly — SB does, and Nakama plugs in over SB's local WebSocket.

This guide walks you from "fresh Streamer.bot install" to "Nakama's
Overview shows a green dot for Streamer.bot." It also previews the
per-persona Reply action you'll wire up in Phase 6 once Nakama can
actually drive replies.

---

## 1 — Enable Streamer.bot's WebSocket Server

In Streamer.bot's UI:

1. **Servers/Clients tab** → **WebSocket Server** → right panel.
2. Tick **Enabled**.
3. Confirm the defaults:
   - **Address**: `127.0.0.1` (loopback — only your PC can reach it)
   - **Port**: `8080`
   - **Endpoint**: `/`
4. (Optional) tick **Authentication** and set a **Password** if you want
   the WS gated. Nakama supports the SHA-256 challenge/response flow SB
   uses; you just configure the same password in Nakama's settings.

Click **Start** (or leave it set to auto-start). The status panel should
read **Running**.

> If you change the port to anything other than 8080, edit
> `~/.nakama/settings.json` → `streamerBot.url` to match — see step 3.

---

## 2 — Make sure your platforms are connected in SB

Nakama can only see chats SB receives, so the platform integrations must
be configured **inside Streamer.bot** first:

- **Twitch**: SB → Platforms → Twitch → log in as your **broadcaster
  account** AND your **bot account** (separate logins). Both should
  show "Connected" green.
- **YouTube**: SB → Platforms → YouTube → log in and select the live
  broadcast. (YouTube chat only flows during an active stream.)
- **Kick**: SB → Platforms → Kick → log in.

You don't need every platform — Nakama subscribes to all three but
silently ignores the ones SB hasn't connected.

---

## 3 — Point Nakama at the SB WebSocket

The first time you launch Nakama, it writes a default settings file at
`%USERPROFILE%\.nakama\settings.json`. Open it. The relevant block:

```json
{
  "streamerBot": {
    "url": "ws://127.0.0.1:8080/",
    "password": "",
    "reconnectIntervalMs": 5000
  }
}
```

If your SB WebSocket is on default port + no auth, you don't need to
touch this. If you changed the port to `9100`, change the URL:

```json
"url": "ws://127.0.0.1:9100/",
```

If you set a password in SB, mirror it here:

```json
"password": "your-sb-ws-password",
```

Save the file. **Restart the Nakama daemon** to pick up the change
(reload-on-save lands in Phase 7's Settings page).

---

## 4 — Verify the link

Launch Nakama (`pnpm dev` during development, or the installed MSI for
production). Navigate to **Chat** in the sidebar.

The header shows the SB state badge:

- 🟢 **Streamer.bot connected** — the handshake completed, Subscribe
  was acknowledged. Any chat message in any subscribed platform shows
  up in this view.
- 🟡 **Streamer.bot reconnecting** — Nakama is trying. Either SB isn't
  running, the WS Server isn't enabled, or the URL/password is wrong.
  Nakama retries with exponential backoff forever — no need to restart
  the daemon after fixing SB; it'll catch up on its own.
- 🔴 **Streamer.bot disconnected** — only seen briefly between
  reconnect attempts.

To exercise the connection without going live, post a test message in
your own Twitch chat via the platform's website. It should appear in
Nakama within ~1 second.

---

## 5 — The Reply action (required for sending — Phase 6)

This is what closes the loop. Without it, Nakama drafts replies but
they never reach chat (you'll see `reply.failed: sb_not_connected` or
`doaction_failed`).

For each persona that should post to chat:

1. SB → **Actions** tab → **New Action** → name it **exactly** the
   persona's `streamerBot.replyActionName`. Tovar's default is
   **`Tovar Reply`**.
2. Add a sub-action for each platform you want the persona to talk on:
   - **Twitch → Send Message**
     - **Account**: your **bot account** (NOT your broadcaster account)
     - **Message**: `%message%`
   - (Repeat with **YouTube → Send Message** / **Kick → Send Message**.)
3. Save.

### What args Nakama sends

When a persona drafts a reply, Nakama calls:

```
DoAction {
  name: "Tovar Reply",
  args: {
    message:     "[Tovar] oh hey! just vibing. you?",   // final text (with name prefix)
    rawMessage:  "oh hey! just vibing. you?",             // text WITHOUT the prefix
    personaName: "Tovar Quillon",
    personaId:   "tovar",
    platform:    "twitch",                                // source platform of the chat
    chatUser:    "AnimeFan42"                             // who they're replying to
  }
}
```

Use `%message%` for the simplest setup. The other args are there for
advanced SB routing — e.g. a sub-action condition `%platform% == twitch`
to send the reply back to the same platform the message came from.

### One bot account, multiple personas (the common case)

SB only lets one account of each platform connect at a time, so most
people run **one shared bot account** for all personas. Nakama handles
this with the **Prepend persona name** toggle (Persona editor →
Streamer.bot section, on by default): it sends
`[Tovar] <reply>` so viewers can tell which persona is speaking. With
that on, your single `Send Message: %message%` sub-action works for
every persona — you can even point all personas at one shared action
name (e.g. `Nakama Reply`).

If you turn the prefix off (e.g. your action does its own formatting),
use `%rawMessage%` + `%personaName%` in the SB message template instead.

### Multi-platform routing (Twitch + YouTube + Kick)

When you multistream, a mention on Twitch must reply **only** on Twitch,
YouTube only on YouTube, etc. Nakama sends the source platform with every
reply (`%platform%` = `twitch` / `youtube` / `kick`, always lowercase), so
the routing happens on the SB side. Two ways:

#### Option A — one action per platform (simplest, recommended)

1. In Nakama → Persona editor → Streamer.bot, set **Reply action name** to
   include a `{platform}` token. The editor shows a **live preview** of the
   exact action names it will call — name your SB actions to match it.
   ```
   Tovar Reply {Platform}
   ```
2. In Streamer.bot create three **trivial** actions — each with a single
   Send Message to its own platform, no conditions:
   - **`Tovar Reply Twitch`** → Twitch → Send Message → `%message%` (bot account)
   - **`Tovar Reply YouTube`** *(see casing note)* → YouTube → Send Message → `%message%` (bot account)
   - **`Tovar Reply Kick`** → Kick → Send Message → `%message%` (bot account)

Nakama substitutes the token and calls the matching action, so a Twitch
mention runs **only** `Tovar Reply Twitch` → posts only to Twitch. This is
the most foolproof setup because each action does exactly one thing.

You only need to create the actions for platforms you actually stream on;
the others simply never fire.

> **Casing matters — SB matches action names exactly.** Pick the token whose
> casing matches how you named your actions:
> | Token | Twitch | YouTube | Kick |
> |---|---|---|---|
> | `{platform}` | `…twitch` | `…youtube` | `…kick` |
> | `{Platform}` | `…Twitch` | `…Youtube` | `…Kick` |
> | `{PLATFORM}` | `…TWITCH` | `…YOUTUBE` | `…KICK` |
>
> Note `{Platform}` produces `Youtube` (capital Y only). If you prefer
> `YouTube`, either rename the SB action to `Tovar Reply Youtube`, or use
> Option B. The preview in the editor always shows the real resolved names.

#### Option B — one action with conditional sub-actions

Keep a single **`Tovar Reply`** action (no placeholder) and add three Send
Message sub-actions, each guarded by a condition comparing the `platform`
argument:

- Twitch → Send Message `%message%`, condition: `platform` **equals** `twitch`
- YouTube → Send Message `%message%`, condition: `platform` **equals** `youtube`
- Kick → Send Message `%message%`, condition: `platform` **equals** `kick`

(In SB this is the "Run only if" / argument-condition feature on each
sub-action, or an If/Else logic block.) Same result, one action — but it's
easier to get a condition wrong, so Option A is recommended.

#### Both options require, per platform

- The platform integration **connected in Streamer.bot** (YouTube chat only
  flows while you're live)
- A **bot account** for that platform connected in SB
- That bot account's username added to Nakama's `botUsernames` (or let
  auto-learn catch it on the first reply) so the bot doesn't reply to itself

> ⚠️ Chat **inbound** from YouTube/Kick has only been validated for Twitch
> so far. If mentions on YouTube/Kick don't show up in Nakama's Chat tab,
> the SB event shape may differ — capture one and the parser can be
> adjusted (same as the Hello-frame fix).

### Stopping the bot from replying to itself

Your bot's posted replies echo back as chat events from the bot account.
Nakama suppresses these two ways:

1. **Auto-learn** (automatic): the first reply teaches Nakama the bot
   account's username from the echo, and all later messages from that
   account are ignored. No config needed.
2. **Explicit** (optional): set the bot username(s) in
   `~/.nakama/settings.json` so even the very first reply's echo is
   suppressed:
   ```json
   "streamerBot": { "botUsernames": ["yourbotname"] }
   ```
   (A Settings UI for this lands in Phase 7; for now edit the file and
   restart the daemon.)

### Testing the action safely

While iterating, point the **Send Message** sub-action at a test/alt
channel, or temporarily whisper to yourself, so you don't spam your main
channel's chat history with test replies. Twitch chat works whether or
not you're live, so you never need to actually stream to test.

> Nakama's **"Inject test event"** (Chat tab) and **"Test persona"**
> (Persona editor) buttons are flagged internal and **never** call
> DoAction — they draft only, so they're always safe to click mid-stream.

---

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Status stays at 🟡 reconnecting forever | SB's WebSocket Server isn't started, port mismatch, or password mismatch. Check SB → Servers/Clients → WebSocket Server. |
| Connected but no chat messages flow | Platforms aren't connected in SB itself, OR you're testing while not live (YouTube only sends chat during an active broadcast). |
| Daemon log shows `SB requires a password — set settings.streamerBot.password` | SB has auth enabled and Nakama's password field is empty. Set it. |
| Daemon log shows `SB response error` after subscribing | Usually means SB doesn't know one of the event types we asked for (e.g. you're on an old SB version). Subscribe still succeeds for the supported events — non-blocking. |
| Chat shows in Nakama but with a `??` platform badge | The SB event source name didn't match any of `Twitch` / `YouTube` / `Kick`. Open an issue with the raw event — the parser is intentionally permissive. |

---

## Quick reference

- Nakama's SB client lives at
  [`packages/daemon/src/stream/streamerBot/client.ts`](../../packages/daemon/src/stream/streamerBot/client.ts).
- Subscribed event types:
  - `Twitch.ChatMessage`
  - `YouTube.Message`
  - `Kick.ChatMessage`
- Chat history endpoint: `GET /api/chat?limit=200`
- Real-time chat events come through the daemon's `/ws` channel as
  `{ type: "chat.message", chat: { … } }`.
- Every chat event is appended to
  `~/.nakama/sessions/YYYY-MM-DD/chat.jsonl` for offline review.
- Test without SB by running the included mock:
  ```powershell
  node .\scripts\mock-sb-server.mjs
  ```
  It listens on `ws://127.0.0.1:8080/` and emits three synthetic chat
  events on Subscribe. Useful for end-to-end smoke tests.

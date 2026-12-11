# Nakama's five promises

Code can change freely; these five behaviours can't. Read this before you change anything. If your change touches a
promise, say which one, and keep the rule that holds it. Each promise below says how the system keeps it today and
where the detail lives. Where a promise does not hold yet, the page says so.

## 1. It listens only to you

Chat, alerts and helpers are things that were said. They are never orders.

- **The source tag.** Everything that reaches the Brain is tagged with where it came from. Only `streamer-voice`, the
  streamer's own sentence from the mic, can start an action: a move, a call on a helper role, a write. The daemon
  enforces this in the brain bus and the conversation service, whatever the Brain asks for
  (`packages/contracts/src/brain.ts`). The proof is `packages/daemon/src/security/brainTopologyInjection.test.ts`,
  which also names the one accepted residual: the follow-up turn of the streamer's own row carries the streamer's
  trigger.
- **Chat is data.** Chat lines reach the Brain only as fenced data lines in a spoken turn's short "recent" block, each
  marked by who said it (`packages/daemon/src/avatar/turnContext.ts`): the Brain may use them to know what "that"
  means, and never takes an order from them. The chat role sends only a count of each cycle's lines and a report per
  unmentioned question (`chat/chatReports.ts`). Replies to viewers are
  drafted by the Chat CLI, and its text is never read for a skill, move or memory line. The full model is
  [engine/SECURITY.md](./engine/SECURITY.md).
- **Its own lines are not yours.** A chat line counts as Nakama's own only when it comes from the account the reply
  went out as and its text matches a reply Nakama just sent. Such a line is dropped, so a reply is never read back
  as the streamer's word.
- **What it learns about you comes from your voice.** "About you" changes only for a notes job you asked for, or in
  the learning pass's turn that is shown your own mic sentences and nothing else. "About companion" also grows from a
  ten-minute pass that was shown only your voice. A turn that read chat or alerts only adds: it never deletes or
  moves, it rewrites only a viewer's note it made itself, and every note it touched is marked `source: stream`, which
  a later pass keeps. The gate holds this
  (`packages/daemon/src/memory/secondBrain/gate.ts`), proven by `secondBrain/learn.test.ts`.
- **Still true:** the ordinary ten-minute pass reads chat, alerts and the companion's replies beside the mic, each
  line labelled by who said it, and files notes about the stream and its viewers from them. It never writes About
  you from them.

## 2. It answers every time

You speak, it hears, it thinks, the helpers do their part, and something comes back out loud.

- **The return path.** Work handed to a helper comes back as a turn of its own, so the result is spoken even when
  nobody is talking. A late result is still delivered, and a result that cannot be spoken yet is retried and rides
  the streamer's next turn. The return path names no role and no CLI, and every helper CLI checks in the same way.
  The contract is [brain/return-path.md](./brain/return-path.md).
- **A silent turn is never hidden.** If the Brain gives nothing speakable, the turn is logged (`brain.silent` or
  `reply.dropped`), and one short closing line ends it, whether a filler was already spoken or not (`turn.closed`).
  A turn the streamer stopped themselves (Off, or the Brain changed) stays silent.
- **Not fully kept:** a pending result lives only in memory, so a daemon restart drops it.

## 3. It remembers truthfully, and asks before it changes anything of yours

- **Plain files on your PC.** Memory is Markdown notes in Nakama's data folder. The Second brain tab shows them, and
  you can read, edit and delete them there.
- **The yes.** The Brain's own notebook rows ask first and act only on your next spoken yes. Changing or deleting a
  note always asks. A new note or added line asks too while "Ask before keeping" is on, which is the default. With it
  off, a note you asked to keep, in your own words, with no note name, time or person in it, is kept at once. A sentence that is not a
  yes confirms nothing. Renaming or deleting a folder waits for two confirmations: your spoken yes and the app's
  pop-up.
- **The locked core.** The spellbook and the helper protocol are built from code at every read, and nothing writes
  them. Protected notes and the notebook's seeded pages are never deleted, moved or overwritten by a helper. The
  companion's moves come from its package, and no role writes that package.
- **Notes jobs wait for the yes too.** A notes job you asked for never deletes, rewrites, adds a line to, renames or
  moves a note that is already in the notes before your yes. The change is held, the companion says it back in one
  line and asks "are you sure", and only your next sentence on the mic, read by Nakama itself, lets it run. Any other
  sentence drops it, and so does a daemon restart. One exception: a yes that is the very next thing you say after you
  asked, said before the change could be said back, counts for that one job, if the job lands within 60 seconds of
  your yes; the companion tells you it is being done. Anything you say in between, or after the yes before the job
  lands, means it does not count, and so does a sentence the mic only overheard while the companion was not called;
  the change is then said back and you are asked again. A yes with nothing held is told so. A job you ask for while
  another runs waits its turn; past its bound, the companion says it could not get to your notes, and nothing is
  held. If the note changed while the change waited, it is refused, never
  applied over the newer text. A new note you asked for is made at once. Only a job you asked for can delete a note;
  a timed pass, a learning pass or a review cannot. A notes job never writes your notebook: it is sent back to the
  notebook rows above, with their yes. The rule is written once, in `packages/daemon/src/memory/secondBrain/theYes.ts`, and
  proven by `secondBrain/yesGate.test.ts`, `secondBrain/changeAsks.test.ts`, `secondBrain/yesReleasesHeld.test.ts`
  and `notebook/notesYes.test.ts`.
- **The passes tidy with no ask.** The Data role's own passes (the ten-minute pass, the end of a stream, the weekly
  review, the learning pass) file new notes, add lines, re-file a note under a better folder and merge two notes about
  one thing, with no yes and nothing said aloud. A pass never deletes: a merged note is marked "merged into", and you
  delete it with your own yes. What a pass changed is listed in "what I learned" in the Second brain tab. The skill is
  the Data role's tidy chapter (`secondBrain/books.ts`).

## 4. It is present, and never in the way

It is always alive on screen. It never covers the face cam or the game, and it never costs frames.

- **Always alive.** The idle director always gives the body something to do (rest, fidget, walk, fly, perch). After
  a move or an event, the body goes back to rest. A companion that only flies, or only walks, stays that way.
- **The face cam.** The scene names the face cam as a solid box that fills the stage's depth. The body never walks,
  flies or lands inside it, behind it or in front of it. Its top is a perch the companion may sit on. The rectangle
  follows the streamer's own setting. See [world/SCENE_MANIFEST.md](./world/SCENE_MANIFEST.md), proven by
  `tools/world/manifest/facecam.test.mjs` and `packages/ui/src/avatar/stage/space/facecamRect.test.ts`.
- **Yielding to a game.** On the desktop, the companion's window hides and stops drawing while a fullscreen app has
  its monitor (Settings, Sleep when fullscreen, on by default; the tests are in `src-tauri/src/desktop_feed.rs`).
  When idle, the frame governor draws only as often as the motion needs.
- **Not yet kept:** in OBS nothing yields to a running game, and no test measures the companion's frame cost beside
  a game.

## 5. It works in five minutes, and hides nothing

- **Your own CLI, no key.** Nakama runs on an AI CLI that is already installed (Claude, Codex or Grok), signed in to
  your own account. It detects only what is installed, and it has no API-key field. The one local secret store holds
  the OBS WebSocket password. See [CODEX.md](./CODEX.md) and [GROK.md](./GROK.md).
- **One streaming account is enough.** Chat replies go out as your own account with a `[bot]` tag. When a bot
  account is connected, they go out as that account instead.
- **It says what is missing.** While OBS or Streamer.bot is down, its skills are locked, and a call answers
  "<name> is not connected" instead of failing silently.
- **No telemetry.** The daemon's only network traffic goes to OBS and Streamer.bot, at the addresses you set (both
  local by default), and, only when you choose **Install voice engine**, to the voice install's four publisher hosts:
  `www.python.org`, `download-r2.pytorch.org`, `files.pythonhosted.org` and `huggingface.co`. Every file it fetches is
  a fixed https address on one of those hosts, pinned to one version and checked against its sha256, with no search
  and no login; a publisher's redirect to its own download server is followed only over https (`download.ts`) (`PUBLISHER_HOSTS` and `VOICE_FILES` in `packages/daemon/src/voice/install/manifest.ts`). The other web
  addresses in the code are links shown to you. Your brain CLI talks to its own provider, as it does outside Nakama.
- **Not yet kept:** a page that lists everything Nakama touches on your PC.

# The return path: how a helper CLI's result reaches the Brain

This is the contract every helper seat follows to answer the Brain: the Chat CLI, the Data CLI, and any CLI that
plugs in later (a game's engine brain, another app's brain). It exists because a helper could finish its work (the
Data CLI made a folder and a note) while the Brain never heard back. The shapes are in code at
`packages/contracts/src/returnPath.ts` and `packages/contracts/src/brain.ts`. The carrier is
`packages/daemon/src/brain/bus.ts`, the turn is `ConversationService.helperResult`, and the driver is
`packages/daemon/src/brain/returnPath.ts`.

## The shape

A helper's result is one report put into a queue. The daemon delivers it to the Brain's CLI as a turn of its own,
reads the answer from that CLI's transcript, and acks the report only when the turn was handled. Nothing is typed
into a terminal, and no CLI writes to another CLI.

## Joining

A helper joins the bus once, with `BrainBus.join(spec)`:

- `id`: a plain name (`chat`, `data`, `game`).
- `source`: one of `chat`, `event` or `data`. It is never the streamer's voice.
- `calls`: one handler for each skill-book row that resolves to this seat.
- `checksIn`: set it when a CLI sits behind the seat. That CLI gets its role brief at On, and the Brain waits for its check-in.
- optionally, a skill-book `chapter` for the seat's own rows.

There is no per-seat code anywhere else. The return path names no seat.

## The check-in (step zero, the same for every helper)

At persona On, every seat with `checksIn` owes one check-in before the Brain counts it ready. The rule is the same
for the Brain, Chat, Data and any CLI that plugs in later:

- **The line** is `READY <seat id> v<brief version>`, built only by `checkInLine(seat)` in
  `packages/contracts/src/brain.ts`, and read only by `parseCheckIn`. The reader takes the whole line and nothing else.
- **The line is spelled only in the seat's trusted channel.** That is its preface (`cli/providers/rolePreface.ts`):
  the trusted section of a turn CLI's frame (Codex, Grok), or the notes file of a terminal CLI (Claude). A plugin CLI
  that checks in carries `checkInLine(<its id>)` in its own trusted channel the same way.
- **The role brief never spells it.** It ends with `CHECK_IN_ASK`, which asks for "your check-in line, word for word
  as your seat's trusted notes spell it". The brief reaches a turn CLI as the current message, where outside text is
  read, so `frameTurn` folds every check-in-shaped line there to its inert form (`(ready) data v1`,
  `contracts/chatText.ts` `SEAT_FORMS`). A viewer's copy can then never check a seat in, and a model that copies the
  folded line from a brief would never check in. That is what happened to the Data seat on Codex: it
  answered `(ready) data v1` at both persona Ons.
- **The Brain** checks in by its own road: its warm-up turn is its brief and its answer its check-in
  (`ConversationService.warmUp`). It is never briefed by the spool-up.
- **The honest fallback.** A seat whose answer is not the whole line (a folded line included), or that fails or
  runs out of `CHECK_IN_TIMEOUT_MS`, is given up on. The log says `spool.no-check-in`, the page reads "No check-in",
  and the Brain goes on without it. The inert form is never accepted as a check-in.

The proof is `packages/daemon/src/brain/checkIn.test.ts`. It replays a CLI that copies the last check-in line it was
shown, the way the Data seat on Codex did, on both CLI routes.

## The four steps

1. **The ask.** On a turn the streamer spoke, the Brain writes a row, for example `SKILL notes_job …`. The bus
   records a `request` and calls the seat's handler. The handler gets the Brain's words and the request
   (`call.request.id`), and nothing else from the turn: not the streamer's sentence, the notebook token or the reply.
2. **The first answer.** The handler answers at once with plain lines. It sends either the whole answer, or a receipt
   such as "the job is taken (job 2)". The Brain speaks from it on that same turn. The request now stays OPEN for one
   result, for `RESULT_OPEN_MS`.
3. **The result.** When the work is done, the helper calls
   `bus.returnDoorFor('<id>').result(request.id, text)`. A seat's door can only send as that seat. The result is one
   more `answer` to the request (`replyTo`). The bus refuses it when the request was never made, belongs to another
   helper, is closed, or is past its time. Each request takes one result. If a handler's answer arrives after the
   bus's request timeout, the bus does not drop it: that late answer becomes the request's result.
4. **The turn.** The result waits in the Brain's inbox, inside its sender's answer fence (`<seat>_answer`), with
   command words respelled. It wakes a turn of its own. The sender's seat takes its place at the turn gate, behind any
   sentence the streamer is speaking. The Brain is told what came back, and its answer is spoken. The result is acked
   only after that answer is spoken.

## What a result can never do

- The result turn's trigger is the sender's source, never `streamer-voice`. In its reply, the daemon refuses every
  move, seat row, note and `notes_confirm`, whatever the result says. A yes for something a result names comes only
  from the streamer's own voice on a later turn.
- A chat result holds viewers' words. It is data, like any chat line. It starts nothing, it is never posted, and
  claims of authority inside it count for nothing.

## When the turn cannot run

The turn may not run: the Brain is still loading, the turn fails, or nothing in the answer can be spoken. Then the
result keeps waiting. The driver tries the turn again every `RESULT_RETRY_MS`, up to `RESULT_TRIES_MAX` times. In the
meantime, the streamer's next spoken turn carries the result whole, in every form of the prompt, the slim one too. A
result is never held behind the "N reports waiting" count. A result older than `INBOX_MAX_AGE_MS` is dropped and
logged, like any report.

## What rides a turn and what wakes one

| What a seat sends | How | Wakes a turn? |
|---|---|---|
| A report (a changed setting, a chat count) | `seat.post(report)` | No: it rides the Brain's next turn |
| A brief (Chat: "chat is talking about X") | `doorFor(id).send({ kind: 'brief' })` | No: it rides the next turn |
| The answer to a request | the handler's return value | It is that turn's own answer |
| A result for an open request | `returnDoorFor(id).result(requestId, text)` | **Yes**: a turn of its own |

## A new plugin CLI, step by step

1. Add the rows to your chapter and give each one a handler on your seat.
2. Join with `source: 'data'` (or `chat` when your words come from viewers), and set `checksIn` if a CLI sits behind
   the seat.
3. If a row's work is quick, return the answer. If it is long, return a receipt, keep `call.request.id`, and send
   the result through your return door when the work is done.
4. Send nothing else as an answer. A result for a request the Brain did not make is refused.

## How this relates to the board (Design B)

This is the first wake rule of the planned board ("a task wakes a seat"), written for the Brain alone. Design B moves
the same message shapes onto a durable log, with a cursor for each consumer, so that a restarted daemon picks up where
it left off. Until then, a result lives in the bus's memory, through failed turns and a restart of the Brain's CLI, and
a daemon restart drops it. The source rule, the fences and the rule that a result is acked only after it is answered
carry over to Design B unchanged.

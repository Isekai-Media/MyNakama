import type { Ref } from 'react';
import type { SpokenSource } from '../../api/utterance.ts';
import type { StripReply } from './spokenStrip.ts';
import './spokenReplyRow.css';

/**
 * The row kind is the claim: only the hub publishes a spoken utterance, and only for a line on its
 * say lane. Trap 8 replaces this constant's source with the persona record's own wording.
 */
export const STRIP_ROW_AI_LABEL = 'AI';

const SOURCE_LABELS: Readonly<Record<SpokenSource, string>> = {
  conversation: 'Talking', chat: 'Chat reply', alert: 'Alert', thought: 'Thought', manual: 'Said', plugin: 'Agent',
};

/**
 * One reply the companion was heard saying: who, the AI label, and one row per phrase. Shared with
 * the Streamer section's AI panel, so it imports nothing of the desk page. Text renders as text only.
 */
export function SpokenReplyRow({ reply, name, latest, lastPhrase }: {
  reply: StripReply;
  /** The persona record's sanitized name (`stripDisplayName`); never read from the utterance's text. */
  name: string;
  latest: boolean;
  lastPhrase?: Ref<HTMLLIElement>;
}) {
  return <article className="spoken-reply" data-latest={latest} data-source={reply.source}>
    <p className="spoken-reply-who">
      <strong className="spoken-reply-name">{name}</strong>
      <span className="spoken-reply-ai">{STRIP_ROW_AI_LABEL}</span>
      <span className="spoken-reply-source">{SOURCE_LABELS[reply.source]}</span>
    </p>
    <ol className="spoken-reply-phrases">
      {reply.phrases.map((phrase, index) => <li key={phrase.phraseIndex} data-phrase={phrase.phraseIndex}
        ref={index === reply.phrases.length - 1 ? lastPhrase : undefined}>{phrase.text}</li>)}
    </ol>
  </article>;
}

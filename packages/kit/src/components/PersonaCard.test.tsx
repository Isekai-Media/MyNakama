/** A renamed persona's card shows only the name the user gave it: the id is a folder name, never a second name. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PersonaCard, type PersonaFacts } from './PersonaCard.tsx';

const renamed: PersonaFacts = { id: 'wren', displayName: 'DragyBot', cli: { command: 'claude' }, cooldowns: { perPersonaSeconds: 45 }, filters: { respondToMentions: ['@DragyBot'] } };
/** What the person reads: the markup with every tag (and so every attribute) taken out. */
const shown = (html: string) => html.replace(/<[^>]*>/g, ' ');
const card = (pid?: number) => renderToStaticMarkup(<PersonaCard persona={renamed} companion="dragon" state={pid ? 'running' : 'stopped'} seats={[]} voice="off" micOn={false} pid={pid} />);

it('after a rename the card names the persona only by the name it was given, never by its id', () => {
  const text = shown(card());
  expect(text).toContain('DragyBot');
  expect(text).not.toContain('wren');
});

it('a running persona still shows its process number, and the id stays out of it', () => {
  const text = shown(card(4242));
  expect(text).toContain('pid 4242');
  expect(text).not.toContain('wren');
});

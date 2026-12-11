/**
 * Overview's brain box (2026-11-21): no per-CLI start button, a Brain heading with the Brain first, then a
 * Helpers heading with Chat and Data Scientist; each row shows its state only. The server render shows the first
 * frame (the daemon connected, the lists not read yet), so the rows are rendered through the adapter's own pieces.
 */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { HelpersCard } from './HelpersCard.tsx';

const source = readFileSync(new URL('./HelpersCard.tsx', import.meta.url), 'utf8');

it('has no start button and never warms a CLI on its own: the three start with the companion', () => {
  expect(source).not.toMatch(/postWarmCli|icon="play"|Start the .* helper/);
});

it('reads the spool-up from the brain load read and the runtime the Persona page uses, never a second state', () => {
  expect(source).toContain('useBrainLoadState(');
  expect(source).toContain('useRuntime(');
  expect(source).toContain('seatState(on, seat, voice, row.state)');
});

it('waits for the daemon with one empty state, and names the box after the Brain and its helpers', () => {
  const html = renderToStaticMarkup(<MemoryRouter><HelpersCard connected={false} className="" /></MemoryRouter>);
  expect(html).toContain('>Brain and helpers<');
  expect(html).toContain('Waiting for Nakama');
  expect(html).not.toContain('data-kit="row-group"');
});

it('the groups come in the order Brain, then Helpers', () => {
  expect(source.indexOf('BRAIN_BOX_GROUPS.map')).toBeGreaterThan(0);
  expect(source).toContain('<RowGroup key={group.id} title={group.title}>');
});

it('the chat CLI helper shows only while streaming now is on: rows and the pill both pass the one rule', () => {
  expect(source).toContain('useStreamerFacts()');
  expect(source).toContain('helperRows(known ?? []).filter((row) => helperShown(row.id, streamingNow))');
  expect(source).toContain('spool.seats.filter((seat) => helperShown(seat.id, streamingNow))');
});

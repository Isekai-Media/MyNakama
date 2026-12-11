/** The settings screen's frame: a named group of rows, one setting row, and the danger zone. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Btn, DangerAction, DangerZone, RowGroup, SettingRow, SettingsGrid, Toggle } from '../src/index.ts';

describe('the row group', () => {
  it('names its rows with a heading and an optional sentence, and is a labelled section with no frame', () => {
    const html = renderToStaticMarkup(<RowGroup title="Helpers" description="The two that help."><span>row</span></RowGroup>);
    for (const s of ['data-kit="row-group"', 'aria-label="Helpers"', '>Helpers</h3>', '>The two that help.<', '>row<']) expect(html).toContain(s);
    expect(html).not.toMatch(/border|rounded-card|bg-surface/);
  });

  it('shows an aside on the heading only when given one', () => {
    expect(renderToStaticMarkup(<RowGroup title="Brain" aside={<b>1</b>}>x</RowGroup>)).toContain('<b>1</b>');
    expect(renderToStaticMarkup(<RowGroup title="Brain">x</RowGroup>)).not.toContain('shrink-0');
  });
});

describe('the settings grid', () => {
  it('is a size container whose groups go side by side only when IT is wide, never by the window', () => {
    const html = renderToStaticMarkup(<SettingsGrid><i>a</i><i>b</i></SettingsGrid>);
    for (const s of ['data-kit="settings-grid"', '@container', 'grid-cols-1', '@4xl:grid-cols-2', 'gap-gutter', '<i>a</i><i>b</i>']) expect(html).toContain(s);
    expect(html).not.toMatch(/(^|[\s"])(sm|md|lg|xl|2xl):grid-cols/);
  });
});

describe('the setting row', () => {
  it('shows its label, its help and its control; the control drops under the words when the ROW is narrow', () => {
    const html = renderToStaticMarkup(<SettingRow label="Quiet hours" help="It rests at night." control={<Toggle checked label="Quiet hours" />} />);
    for (const s of ['data-kit="setting-row"', '>Quiet hours<', '>It rests at night.<', 'data-kit="toggle"', '@container', 'flex-col', '@sm:flex-row']) expect(html).toContain(s);
    // The row follows its own width, never the window's: a half-width column on a wide window stacks too.
    expect(html).not.toMatch(/(^|[\s"])sm:flex-row/);
  });

  it('puts a wide control below and a note under everything, and leaves out what it is not given', () => {
    const html = renderToStaticMarkup(<SettingRow label="Size" below={<i>slider</i>} note="Locked for now." />);
    expect(html.indexOf('<i>slider</i>')).toBeLessThan(html.indexOf('Locked for now.'));
    expect(renderToStaticMarkup(<SettingRow label="Size" />)).not.toContain('text-caption');
  });
});

describe('the danger zone', () => {
  it('is one labelled block on the action edge, holding its actions with their words, button and status', () => {
    const html = renderToStaticMarkup(
      <DangerZone>
        <DangerAction label="Reset" help="Back to the defaults." action={<Btn variant="danger">Reset</Btn>} status={<p role="status">Done.</p>} />
      </DangerZone>,
    );
    for (const s of ['data-kit="danger-zone"', 'aria-label="Danger zone"', 'border-action/40', 'data-kit="danger-action"', '>Back to the defaults.<', 'bg-action', 'role="status"']) expect(html).toContain(s);
  });

  it('takes its own title', () => {
    expect(renderToStaticMarkup(<DangerZone title="Start over">x</DangerZone>)).toContain('aria-label="Start over"');
  });
});

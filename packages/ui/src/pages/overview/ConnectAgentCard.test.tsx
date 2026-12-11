/**
 * The Overview's "Connect an agent" place and the agent's status, rendered to markup
 * from the view the door gives: none, paired and listening, paused, after Disconnect, and the place open.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AGENT_DISCONNECT_SHOWN, CONNECT_AGENT_PLACE, ConnectAgentPlace, type ConnectAgentPlaceProps } from './ConnectAgentCard.tsx';
import { afterDisconnect } from './agentStatus.ts';
import { CONNECT_AGENT_FYI } from '../../onboarding/firstRun/MeetStep.tsx';
import type { AgentDoorView, AgentGrant } from '../../api/plugins.ts';

const grant = (over: Partial<AgentGrant> = {}): AgentGrant => ({
  id: 'g1', name: 'Claude Code', kind: 'cli', grantedAt: 1, lastSeenAt: 2, declaredName: null, level: 'companion',
  fullWhileStreaming: false, paused: false, muted: false, suspended: false, ...over,
});
const PAIRED: AgentDoorView = { requests: [], grants: [grant()] };
const noop = vi.fn();
const place = (over: Partial<ConnectAgentPlaceProps> = {}) => renderToStaticMarkup(
  <ConnectAgentPlace
    view={null} open={false} copy="idle" connectText={null} busy={null} said={null} left={null} confirming={null}
    onToggle={noop} onCopy={noop} onAccept={noop} onRefuse={noop} onDisconnect={noop} onKeep={noop} showDisconnect {...over}
  />,
);

describe('the place', () => {
  it('is always there, under the name the first run points at', () => {
    expect(CONNECT_AGENT_PLACE).toBe('Connect an agent');
    expect(CONNECT_AGENT_FYI).toContain(`“${CONNECT_AGENT_PLACE}”`);
    for (const view of [null, { requests: [], grants: [] }, PAIRED]) {
      const html = place({ view });
      expect(html).toContain('data-connect-agent');
      expect(html).toContain(`>${CONNECT_AGENT_PLACE}<`);
    }
  });

  it('open, gives one Copy button for the connect text, and shows a waiting request with its code to accept or refuse', () => {
    const closed = place({ view: { requests: [], grants: [] } });
    expect(closed).not.toContain('Copy connect text');
    const waiting: AgentDoorView = { requests: [{ id: 'r1', name: 'Codex', kind: 'cli', about: 'Helps me code', code: '0420', askedAt: 1, expiresAt: 2 }], grants: [] };
    const open = place({ view: waiting, open: true });
    expect(open.match(/Copy connect text/g)).toHaveLength(1);
    expect(open).toContain('data-agent-request="r1"');
    expect(open).toContain('>0420<');
    expect(open).toContain('>Accept<');
    expect(open).toContain('>Refuse<');
    expect(place({ view: { requests: [], grants: [] }, open: true })).toContain('No agent is asking yet.');
  });

  it('says when the text is copied, and shows it to select by hand when the copy did not work', () => {
    expect(place({ open: true, copy: 'copied' })).toContain('Copied. Paste it to your agent.');
    const failed = place({ open: true, copy: 'failed', connectText: '# Connect to Sable' });
    expect(failed).toContain('<textarea');
    expect(failed).toContain('# Connect to Sable');
  });

  it('never holds a pairing code outside a waiting request on screen', () => {
    expect(place({ view: PAIRED, open: true })).not.toMatch(/>\d{4}</);
  });
});

describe('the agent\'s status', () => {
  it('shows nothing when no agent has ever been paired', () => {
    for (const view of [null, { requests: [], grants: [] }]) expect(place({ view })).not.toContain('data-agent-status');
  });

  it('paired and listening: names it, its level, Listening, and a Disconnect button', () => {
    const html = place({ view: PAIRED });
    expect(html).toContain('data-agent-status');
    expect(html).toContain('>Claude Code<');
    expect(html).toContain('Companion level');
    expect(html).toContain('>Listening<');
    expect(html).toContain('>Disconnect<');
  });

  it('paused: says it is not listening', () => {
    const html = place({ view: { requests: [], grants: [grant({ paused: true, level: 'full' })] } });
    expect(html).toContain('>Paused<');
    expect(html).toContain('Full access');
    expect(html).not.toContain('>Listening<');
  });

  it('after Disconnect: the agent is gone, with one plain line saying so', () => {
    const html = place({ view: afterDisconnect(PAIRED, 'g1'), left: 'Claude Code' });
    expect(html).not.toContain('data-agent-status');
    expect(html).toContain('Claude Code is disconnected.');
  });

  it('a failed Disconnect keeps the agent and says so', () => {
    const html = place({ view: PAIRED, said: 'The agent could not be disconnected.' });
    expect(html).toContain('>Claude Code<');
    expect(html).toContain('role="alert"');
  });
});

describe('Disconnect is on (the revoke route of the door is built)', () => {
  it('the constant is on, so the Overview renders the agent status with Disconnect', () => {
    expect(AGENT_DISCONNECT_SHOWN).toBe(true);
    const html = renderToStaticMarkup(
      <ConnectAgentPlace view={PAIRED} open={false} copy="idle" connectText={null} busy={null} said={null} left={null} confirming={null}
        onToggle={noop} onCopy={noop} onAccept={noop} onRefuse={noop} onDisconnect={noop} onKeep={noop} />,
    );
    expect(html).toContain('data-agent-status');
    expect(html).toContain('>Claude Code<');
    expect(html).toContain('>Listening<');
    expect(html).toContain('>Disconnect<');
    expect(html).not.toContain('data-disconnect-confirm');
  });

  it('asks once before it acts: the row says what goes and what stays, with Yes and Keep', () => {
    const html = place({ view: PAIRED, confirming: 'g1' });
    expect(html).toContain('data-disconnect-confirm="g1"');
    expect(html).toContain('Disconnect Claude Code?');
    expect(html).toContain('ask and be accepted again');
    expect(html).toContain('conversation and memory stay yours');
    expect(html).toContain('>Yes, disconnect<');
    expect(html).toContain('>Keep<');
    expect(html.match(/>Disconnect</g)).toBeNull();
  });

  it('straight after the last agent is disconnected the status reads that no agent is connected', () => {
    const html = place({ view: afterDisconnect(PAIRED, 'g1'), left: 'Claude Code' });
    expect(html).toContain('Claude Code is disconnected. No agent is connected.');
    const two: AgentDoorView = { requests: [], grants: [grant(), grant({ id: 'g2', name: 'Codex' })] };
    expect(place({ view: afterDisconnect(two, 'g1'), left: 'Claude Code' })).not.toContain('No agent is connected.');
  });
});

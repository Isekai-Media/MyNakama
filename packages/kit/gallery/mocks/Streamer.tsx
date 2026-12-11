import { useState } from 'react';
import {
  ActionBanner, BroadcastBar, Btn, Card, CardColumns, ChatLine, CompanionArt, EventRow, FilterChips, Icon, ReadinessChecklist,
  StatusPill, Toggle, type ChatPlatform, type VoiceMode, type VoiceOutput,
} from '../../src/index.ts';
import { CHAT, EVENTS, PLATFORM_CHIPS, READINESS } from '../sample.ts';
import { Screen } from './parts.tsx';

/** Concept 03 (Broadcast Desk) rebuilt from kit components and sample data. Stream events have their own card;
 *  system alerts are the banner's and the drawer's, never mixed in. */
export function StreamerMock() {
  const [platform, setPlatform] = useState<'all' | ChatPlatform>('all');
  const [mic, setMic] = useState(true);
  const [mode, setMode] = useState<VoiceMode>('on');
  const [output, setOutput] = useState<VoiceOutput>('here');
  const [talking, setTalking] = useState(false);
  const lines = CHAT.filter((c) => platform === 'all' || c.platform === platform);
  return (
    <Screen
      active="streamer"
      title="Streamer"
      subtitle="Live chat, companion voice, stream events and connections."
      aside={(
        <>
          <StatusPill tone="ok" label="Daemon connected" />
          <StatusPill tone="error" label="Streamer.bot disconnected" />
          <StatusPill tone="idle" label="1 persona on" />
        </>
      )}
    >

      <ActionBanner
        title="Streamer.bot disconnected"
        body="Chat replies and stream events are paused. Talking to your companion still works."
        action={{ label: 'Reconnect', icon: 'refresh' }}
      />

      <CardColumns columns={3}>
        <Card
          icon="chat"
          title="Chat"
          subtitle="Each line and where your companion routed it (sample)."
          aside={<StatusPill tone="ok" label="Live" />}
        >
          <FilterChips label="Platform" chips={PLATFORM_CHIPS} value={platform} onPick={setPlatform} />
          <div className="flex flex-col divide-y divide-line">
            {lines.map((c) => <ChatLine key={c.id} {...c} />)}
          </div>
        </Card>

        <Card
          icon="mic"
          title="Companion"
          subtitle="Your on-stream co-host and its voice."
          aside={<StatusPill tone="idle" label="Not speaking" />}
          actions={(
            <>
              <Toggle checked={mic} onChange={setMic} label="Mic" icon={mic ? 'mic' : 'micOff'} />
              <span className="flex-1" />
              <Btn variant="secondary" icon={<Icon name="settings" />}>Voice options</Btn>
            </>
          )}
        >
          <div className="flex gap-4 items-center">
            <CompanionArt companion="dragon" size="md" />
            <span className="flex flex-col gap-1 min-w-0">
              <span className="text-caption text-ink-muted">Last spoken reply (sample)</span>
              <span className="text-body text-ink italic">"That was a fun moment, nice play!"</span>
            </span>
          </div>
        </Card>

        <Card icon="star" title="Stream events" subtitle="Follows, subs, raids and cheers.">
          {EVENTS.map((e) => <EventRow key={e.id} {...e} />)}
        </Card>
      </CardColumns>

      <Card icon="check" title="Connection readiness" subtitle="Core services for a live stream.">
        <ReadinessChecklist items={READINESS} />
      </Card>

      <BroadcastBar mode={mode} output={output} talking={talking} speaking onMute={setMode} onOutput={setOutput} onTalk={setTalking} />
    </Screen>
  );
}

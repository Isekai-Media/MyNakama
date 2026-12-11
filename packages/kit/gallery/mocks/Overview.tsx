import { useState } from 'react';
import {
  ActionBanner, Btn, Card, CompanionArt, ConnectionTile, EmptyState, Icon, IconBtn, ListRow, PowerControl, Slider, Toggle,
  type RuntimeState, type Tone,
} from '../../src/index.ts';
import { HELPERS, LINKS, PERSONAS } from '../sample.ts';
import { Screen } from './parts.tsx';

const STEP: Record<string, { tone: Tone; label: string }> = {
  starting: { tone: 'loading', label: 'Starting' },
  briefed: { tone: 'info', label: 'Briefed' },
  ready: { tone: 'ok', label: 'Ready' },
  silent: { tone: 'warning', label: 'Silent' },
};

/** Concept 01 (Night Desk) rebuilt from kit components and sample data. */
export function OverviewMock() {
  const [picked, setPicked] = useState(PERSONAS[0]!);
  const [power, setPower] = useState<RuntimeState>('stopped');
  const [quiet, setQuiet] = useState(false);
  const [size, setSize] = useState(100);
  const [onAir, setOnAir] = useState(false);
  return (
    <Screen
      active="overview"
      onAir={onAir}
      title="Overview"
      subtitle="Live state of your daemon, Streamer.bot link, and personas."
      aside={(
        <>
          <span className="text-caption text-ink-muted">On air (sample)</span>
          <Toggle checked={onAir} onChange={setOnAir} label="On air (sample)" icon="broadcast" />
        </>
      )}
    >

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {LINKS.map((l) => <ConnectionTile key={l.name} {...l} />)}
      </div>

      <ActionBanner
        title="Streamer.bot is not connected"
        body="Chat replies and stream events wait until it connects. Talking to your companion still works."
        action={{ label: 'Set up', icon: 'link' }}
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter">
        <Card
          icon="paw"
          title="Your companion"
          subtitle="Choose a persona and start your AI companion for the stream."
          className="xl:col-span-7"
        >
          <div className="flex flex-col sm:flex-row gap-6">
            <span className="sm:w-1/2"><CompanionArt companion={picked.companion} pose="hero" size="lg" /></span>
            <div className="flex flex-col gap-4 flex-1 min-w-0">
              <span className="text-eyebrow uppercase tracking-wider text-ink-muted">Persona</span>
              <div className="flex gap-3" role="radiogroup" aria-label="Persona">
                {PERSONAS.map((p) => (
                  <button
                    key={p.persona.id}
                    type="button"
                    role="radio"
                    aria-checked={p === picked}
                    aria-label={p.persona.displayName}
                    onClick={() => setPicked(p)}
                    className="cursor-pointer rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <CompanionArt companion={p.companion} size="md" selected={p === picked} />
                  </button>
                ))}
              </div>
              <span className="text-card-title text-ink">{picked.persona.displayName}</span>
              <span className="mt-auto">
                <PowerControl
                  state={power}
                  subject={picked.persona.displayName}
                  full
                  onPress={(s) => setPower(s === 'running' ? 'stopped' : 'running')}
                />
              </span>
            </div>
          </div>
        </Card>

        <Card icon="layers" title="Helpers" subtitle="The seats that give your companion context and tools." className="xl:col-span-5">
          {HELPERS.map((h) => (
            <ListRow
              key={h.id}
              icon={h.icon}
              title={h.title}
              detail={h.detail}
              state={h.step ? STEP[h.step] : { tone: 'idle', label: 'Idle' }}
              action={<IconBtn icon="terminal" label={`Open ${h.title} CLI`} variant="secondary" />}
            />
          ))}
        </Card>

        <Card
          icon="broadcast"
          title="Streamer"
          subtitle="Live connection and chat activity."
          aside={<IconBtn icon="popOut" label="Open Streamer" />}
          className="xl:col-span-4"
        >
          <EmptyState icon="chat" title="No chat yet" body="Connect Streamer.bot and start your next stream to see chat here." />
        </Card>

        <Card icon="layers" title="Memory" subtitle="Your companion's long-term context." className="xl:col-span-4">
          <EmptyState icon="sparkle" title="Your next stream starts the story" body="Nakama builds shared memory from your conversations, events and notes." />
        </Card>

        <Card icon="settings" title="Quick settings" subtitle="Common controls for your companion." className="xl:col-span-4">
          <ListRow
            icon="moon"
            title="Quiet hours"
            detail="No idle thoughts or alert reactions. Talking still works."
            wrap
            action={<Toggle checked={quiet} onChange={setQuiet} label="Quiet hours" />}
          />
          <ListRow
            icon="expand"
            title="Size"
            detail="Make your companion smaller or larger on screen."
            wrap
            below={<Slider label="Companion size" value={size} min={50} max={200} step={5} onChange={setSize} format={(v) => `${v}%`} />}
          />
          <Btn variant="quiet" icon={<Icon name="settings" />}>All settings</Btn>
        </Card>
      </div>
    </Screen>
  );
}

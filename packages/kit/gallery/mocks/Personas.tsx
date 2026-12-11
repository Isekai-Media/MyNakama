import { useState } from 'react';
import {
  ActionBanner, BroadcastBar, Btn, Card, CompanionArt, EmptyState, Icon, PersonaCard, StepProgress, Toggle,
  type VoiceMode, type VoiceOutput,
} from '../../src/index.ts';
import { PERSONAS } from '../sample.ts';
import { Screen } from './parts.tsx';

/** Concept 02 (Companion Lounge) rebuilt from kit components and sample data. */
export function PersonasMock() {
  const [mics, setMics] = useState(() => Object.fromEntries(PERSONAS.map((p) => [p.persona.id, p.micOn])));
  const [mode, setMode] = useState<VoiceMode>('on');
  const [output, setOutput] = useState<VoiceOutput>('here');
  const [talking, setTalking] = useState(false);
  const [quiet, setQuiet] = useState(false);
  return (
    <Screen
      active="personas"
      layout="top"
      title="Personas"
      subtitle={`${PERSONAS.length} configured · choose a persona to run as your on-stream companion.`}
    >

      <ActionBanner tone="info" title="No persona is speaking yet" body="Tovar is on and waiting for its first line; Ready shows once the voice speaks." />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter">
        <div className="xl:col-span-9 grid grid-cols-1 lg:grid-cols-3 gap-gutter">
          {PERSONAS.map((p) => (
            <PersonaCard
              key={p.persona.id}
              persona={p.persona}
              companion={p.companion}
              state={p.state}
              seats={p.seats}
              voice={p.voice}
              micOn={mics[p.persona.id] ?? false}
              onMic={(on) => setMics({ ...mics, [p.persona.id]: on })}
            />
          ))}
          <EmptyState icon="plus" title="New persona" body="Create another AI companion." action={<Btn variant="secondary" icon={<Icon name="plus" />}>Create</Btn>} />
        </div>

        <Card icon="sparkle" title="Ready when you are" subtitle="Set up and run a companion in three steps." className="xl:col-span-3">
          <StepProgress
            layout="column"
            label="Getting started"
            steps={[
              { id: 'create', label: 'Create or edit a persona', detail: 'Its CLI, cooldown and trigger mentions.', state: 'done' },
              { id: 'start', label: 'Start the persona', detail: 'Its seats brief and check in.', state: 'active' },
              { id: 'live', label: 'Go live and chat', detail: 'It listens, thinks and answers on stream.', state: 'pending' },
            ]}
          />
          <CompanionArt companion="fox" pose="resting" size="lg" />
        </Card>

        <Card icon="volume" title="Voice output" subtitle="How Nakama speaks on stream." className="xl:col-span-4">
          <BroadcastBar compact mode={mode} output={output} talking={talking} speaking={false} onMute={setMode} onOutput={setOutput} onTalk={setTalking} />
        </Card>

        <Card icon="chat" title="Recent activity" subtitle="Latest responses from your companion." className="xl:col-span-4">
          <EmptyState icon="chat" title="No recent activity yet" body="Start a persona to see its conversations here." />
        </Card>

        <Card
          icon="moon"
          title="Quiet hours"
          subtitle="Let your companion rest at set times."
          aside={<Toggle checked={quiet} onChange={setQuiet} label="Quiet hours" />}
          className="xl:col-span-4"
        >
          <p className="text-body text-ink">22:00 → 08:00</p>
          <p className="text-caption text-ink-muted">Talking to your companion still works during quiet hours.</p>
        </Card>
      </div>
    </Screen>
  );
}

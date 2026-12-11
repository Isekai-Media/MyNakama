import { Card, RowGroup } from '@nakama/kit';
import type { SettingsTopic } from './topics.ts';
import { TOPIC_COLUMN } from './layout.ts';

/**
 * A tab's main topics: one card each, its header the one click that opens it in place. A topic's
 * options render only while it is open, so a closed topic makes no reads. A topic of several parts heads each part;
 * a lone part needs no heading. The screen holds which topics are open (`open`, `onToggle`).
 */
export function TopicList({ topics, open, onToggle }: {
  topics: readonly SettingsTopic[];
  open: readonly string[];
  onToggle: (id: string, open: boolean) => void;
}) {
  return (
    <div className={TOPIC_COLUMN}>
      {topics.map((topic) => {
        const isOpen = open.includes(topic.id);
        return (
          <Card key={topic.id} icon={topic.icon} title={topic.title} subtitle={topic.sentence} open={isOpen} onToggle={(next) => onToggle(topic.id, next)}>
            {isOpen && (topic.parts.length === 1
              ? topic.parts.map(({ id, Part }) => <Part key={id} />)
              : topic.parts.map(({ id, title, Part }) => (
                <RowGroup key={id} title={title}>
                  <Part />
                </RowGroup>
              )))}
          </Card>
        );
      })}
    </div>
  );
}

/** The open list after one header press: the topic added or taken out, the others as they were. */
export function toggled(open: readonly string[], id: string, next: boolean): readonly string[] {
  const rest = open.filter((t) => t !== id);
  return next ? [...rest, id] : rest;
}

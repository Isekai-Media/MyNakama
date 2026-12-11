import { Segmented } from '@nakama/kit';
import { Row, type RowProps } from './Row.tsx';

const CHOICES = [
  { id: 'follow', label: 'Follow the companion' },
  { id: 'stay', label: 'Stay in place' },
] as const;

type Place = (typeof CHOICES)[number]['id'];

/** Where the companion's bubbles sit (General → Companion). Follow is the default. */
export function BubbleFollowRow({ prefs, save }: RowProps) {
  const value: Place = prefs.bubbleFollow === false ? 'stay' : 'follow';
  return (
    <Row title="Bubbles" sentence="Follow the companion's head, or stay in one place on the screen. Either way you can drag a line by its top edge, and pin it to keep it.">
      <Segmented
        label="Bubbles"
        hideLabel
        choices={CHOICES}
        value={value}
        isDefault={value === 'follow'}
        onPick={(id) => save({ bubbleFollow: id === 'follow' })}
      />
    </Row>
  );
}

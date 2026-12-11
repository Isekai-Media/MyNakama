// The gallery page of the scaled frame: a stream overlay's preview at its own pixels.
import { ScaledFrame } from '../src/index.ts';
import { State, type Entry } from './registry.tsx';

/** A stand-in page with no daemon behind it: a plain page that names its own size, so each state shows the fit. */
const page = (label: string) => `data:text/html,${encodeURIComponent(`<body style="margin:0;font:64px sans-serif;display:grid;place-items:center;height:100vh;outline:8px dashed;outline-offset:-8px">${label}</body>`)}`;

export const FRAME_ENTRIES: Entry[] = [
  {
    id: 'scaled-frame', group: 'Stream', title: 'Scaled frame', kit: ['ScaledFrame'],
    render: () => (
      <>
        <State name="a 1920 × 1080 stage in a 320-wide row"><ScaledFrame src={page('1920 × 1080')} title="1920 × 1080 sample" page={{ width: 1920, height: 1080 }} width={320} /></State>
        <State name="the chat box, 560 × 420, at half size"><ScaledFrame src={page('560 × 420')} title="560 × 420 sample" page={{ width: 560, height: 420 }} width={280} /></State>
        <State name="a portrait full screen keeps its shape"><ScaledFrame src={page('1080 × 1920')} title="1080 × 1920 sample" page={{ width: 1080, height: 1920 }} width={180} /></State>
      </>
    ),
  },
];

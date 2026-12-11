import { describe, expect, it } from 'vitest';
import { ReplyHold } from './replyHold.ts';

describe('the reply hold', () => {
  it('holds a reply spoken whole until its one caption ends', () => {
    const hold = new ReplyHold();
    hold.turn();
    expect(hold.open(['Here is the table.'])).toBe(false);
    expect(hold.owns('Here is the table.')).toBe(true);
    expect(hold.holding).toBe(true);
    expect(hold.end('Here is the table.')).toBe(true);
    expect(hold.holding).toBe(false);
  });

  it('keeps every phrase of the reply off the panel and ends on the last one', () => {
    const hold = new ReplyHold();
    hold.turn();
    hold.open(['One.', 'Two.', 'Three.']);
    for (const line of ['One.', 'Two.']) {
      expect(hold.owns(line)).toBe(true);
      expect(hold.end(line)).toBe(false);
    }
    expect(hold.owns('Three.')).toBe(true);
    expect(hold.end('Three.')).toBe(true);
  });

  it('a reply line that comes after its first phrases ended still waits for the last', () => {
    const hold = new ReplyHold();
    hold.turn();
    hold.end('One.'); // spoken while the brain was still writing
    expect(hold.open(['One.', 'Two.'])).toBe(false);
    expect(hold.owns('Two.')).toBe(true);
    expect(hold.end('Two.')).toBe(true);
  });

  it('is over at once when nothing is spoken, or the last line already ended', () => {
    const none = new ReplyHold();
    expect(none.open([])).toBe(true);
    expect(none.holding).toBe(false);
    const done = new ReplyHold();
    done.turn();
    done.end('One.');
    done.end('Two.');
    expect(done.open(['One.', 'Two.'])).toBe(true);
  });

  it('a line said twice ends the reply only the second time', () => {
    const hold = new ReplyHold();
    hold.turn();
    hold.open(['Yes.', 'Really.', 'Yes.']);
    expect(hold.end('Yes.')).toBe(false);
    expect(hold.end('Really.')).toBe(false);
    expect(hold.end('Yes.')).toBe(true);
  });

  it('an end from an earlier turn is forgotten when a new turn begins', () => {
    const hold = new ReplyHold();
    hold.end('Okay.');
    hold.turn();
    expect(hold.open(['Okay.'])).toBe(false);
  });

  it('another line takes the panel and ends the hold', () => {
    const hold = new ReplyHold();
    hold.open(['One.', 'Two.']);
    expect(hold.owns('A thought of my own.')).toBe(false);
    expect(hold.holding).toBe(false);
    expect(hold.owns('Two.')).toBe(false); // nothing is held any more: it shows like any line
  });

  it('release drops the hold', () => {
    const hold = new ReplyHold();
    hold.open(['One.']);
    hold.release();
    expect(hold.holding).toBe(false);
    expect(hold.end('One.')).toBe(false);
  });
});

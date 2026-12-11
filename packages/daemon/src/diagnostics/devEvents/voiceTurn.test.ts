/** A failed turn's named cause, from the refusal constants the pool and the conversation export and return. */
import { describe, expect, it } from 'vitest';
import { POOL_NOT_READY_PREFIX, POOL_NO_PERSONA_ERROR, POOL_REPLY_TIMEOUT_ERROR } from '../../avatar/cliPool.js';
import { STILL_LOADING_PREFIX } from '../../avatar/conversation.js';
import { turnFailureCodes, turnOutcomeCodes } from './voiceTurn.js';

describe('a failed turn`s named cause', () => {
  it('POOL_NO_PERSONA', () => expect(turnFailureCodes(POOL_NO_PERSONA_ERROR)).toEqual(['POOL_NO_PERSONA', 'TURN_FAILED']));
  it('POOL_CLI_NOT_READY', () => expect(turnFailureCodes(`${POOL_NOT_READY_PREFIX} (starting)`)).toEqual(['POOL_CLI_NOT_READY', 'TURN_FAILED']));
  it('POOL_REPLY_TIMEOUT', () => expect(turnFailureCodes(POOL_REPLY_TIMEOUT_ERROR)).toEqual(['POOL_REPLY_TIMEOUT', 'TURN_FAILED']));
  it('PERSONA_LOADING', () => expect(turnFailureCodes(`${STILL_LOADING_PREFIX} waiting for chat to check in`)).toEqual(['PERSONA_LOADING']));
  it('TURN_FAILED', () => expect(turnFailureCodes('something new')).toEqual(['TURN_FAILED']));
  it('TURN_ANSWERED and TURN_SILENT', () => {
    expect(turnOutcomeCodes({ ok: true, reply: 'Hi.' })).toEqual(['POOL_ANSWERED', 'TURN_ANSWERED']);
    expect(turnOutcomeCodes({ ok: true, reply: '' })).toEqual(['POOL_ANSWERED', 'TURN_SILENT']);
    expect(turnOutcomeCodes(null)).toEqual(['TURN_FAILED']);
  });
});

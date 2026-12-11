import { describe, expect, it } from 'vitest';
import { buildPersonaEnv } from '../../cli/personaEnv.js';
import { MODERATION_SECRET_ENV, takeModerationSecret } from './secret.js';

const VALID = 'ab'.repeat(32);

describe('takeModerationSecret', () => {
  it('reads the shell\'s 32 bytes as hex', () => {
    const secret = takeModerationSecret({ [MODERATION_SECRET_ENV]: VALID });
    expect(secret).toEqual(new Uint8Array(32).fill(0xab));
  });

  it('removes the value from the environment, so no child the daemon starts inherits it', () => {
    const env: NodeJS.ProcessEnv = { [MODERATION_SECRET_ENV]: VALID, PATH: 'p' };
    takeModerationSecret(env);
    expect(Object.keys(env)).toEqual(['PATH']);
  });

  it('no value means off', () => {
    expect(takeModerationSecret({})).toBeUndefined();
  });

  it.each([
    ['empty', ''],
    ['too short', 'ab'.repeat(31)],
    ['too long', 'ab'.repeat(33)],
    ['not hex', 'zz'.repeat(32)],
    ['a guessable word', 'password'],
  ])('a value that is %s means off, and is removed all the same', (_name, value) => {
    const env: NodeJS.ProcessEnv = { [MODERATION_SECRET_ENV]: value };
    expect(takeModerationSecret(env)).toBeUndefined();
    expect(env[MODERATION_SECRET_ENV]).toBeUndefined();
  });

  it('the name it reads is one the persona allowlist keeps out', () => {
    const env = buildPersonaEnv({ PATH: 'p', [MODERATION_SECRET_ENV]: VALID }, {});
    expect(JSON.stringify(env)).not.toContain(VALID);
  });
});

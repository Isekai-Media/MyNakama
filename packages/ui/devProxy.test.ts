import { expect, it, vi } from 'vitest';
import { createLogger } from 'vite';
import { avatarHttpBypass, devProxyLogger } from './devProxy.ts';

it('quiets only the expected socket abort, keeping upstream and other errors visible', () => {
  const logger = createLogger(); const error = vi.fn(); logger.error = error;
  const wrapped = devProxyLogger(logger);
  const aborted = Object.assign(Error('write ECONNABORTED'), { code: 'ECONNABORTED' });
  wrapped.error('ws proxy socket error:\nstack', { error: aborted });
  expect(error).not.toHaveBeenCalled();
  wrapped.error('http proxy error', { error: aborted });
  wrapped.error('ws proxy socket error:', { error: Object.assign(Error('refused'), { code: 'ECONNREFUSED' }) });
  expect(error).toHaveBeenCalledTimes(2);
});
it('lets avatar HTTP navigation fall through with its URL unchanged', () => {
  const request = { url: '/avatar?tab=studio', headers: {} } as Parameters<NonNullable<typeof avatarHttpBypass>>[0];
  expect(avatarHttpBypass!(request, {} as never, {})).toBe(request.url);
});
it('leaves an avatar WebSocket upgrade to the proxy, which calls bypass on upgrades too', () => {
  const upgrade = { url: '/avatar', headers: { upgrade: 'websocket' } } as Parameters<NonNullable<typeof avatarHttpBypass>>[0];
  expect(avatarHttpBypass!(upgrade, undefined as never, {})).toBeUndefined();
});

import { createLogger, type Logger, type ProxyOptions } from 'vite';

export function devProxyLogger(logger: Logger = createLogger()): Logger {
  const reportError = logger.error.bind(logger);
  logger.error = (message, options) => {
    // Vite installs its own socket error listener after proxy.configure.
    // Only a client abort on that path is expected during StrictMode mounting.
    if (message.includes('ws proxy socket error:') &&
        (options?.error as NodeJS.ErrnoException | undefined)?.code === 'ECONNABORTED') return;
    reportError(message, options);
  };
  return logger;
}

/** Serves avatar page navigation from Vite; a WebSocket upgrade (bypass runs on those too) goes on to the daemon. */
export const avatarHttpBypass: ProxyOptions['bypass'] = request =>
  request.headers.upgrade?.toLowerCase() === 'websocket' ? undefined : request.url;

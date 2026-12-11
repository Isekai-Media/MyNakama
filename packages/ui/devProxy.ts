import { createLogger, type Logger, type ProxyOptions } from 'vite';

export function devProxyLogger(logger: Logger = createLogger()): Logger {
  const reportError = logger.error.bind(logger);
  logger.error = (message, options) => {
    // Vite 5 installs its own socket error listener after proxy.configure.
    // Only a client abort on that path is expected during StrictMode mounting.
    if (message.includes('ws proxy socket error:') &&
        (options?.error as NodeJS.ErrnoException | undefined)?.code === 'ECONNABORTED') return;
    reportError(message, options);
  };
  return logger;
}

export const avatarHttpBypass: ProxyOptions['bypass'] = request => request.url;

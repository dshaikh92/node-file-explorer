const levels = { debug: 10, info: 20, warn: 30, error: 40, silent: 50 } as const;
type LogLevel = Exclude<keyof typeof levels, 'silent'>;
type LogFields = Record<string, string | number | boolean | readonly string[] | undefined>;
type Logger = Record<LogLevel, (message: string, fields?: LogFields) => void>;

const configuredLevel = process.env.LOG_LEVEL?.toLowerCase();
const minimumLevel =
  configuredLevel && Object.hasOwn(levels, configuredLevel)
    ? levels[configuredLevel as keyof typeof levels]
    : levels.info;

export function createLogger(component: string): Logger {
  function write(level: LogLevel, message: string, fields?: LogFields): void {
    if (levels[level] < minimumLevel) return;
    const stream = level === 'warn' || level === 'error' ? process.stderr : process.stdout;
    stream.write(
      JSON.stringify({ ...fields, time: new Date().toISOString(), level, component, message }) +
        '\n',
    );
  }

  return {
    debug: (message, fields) => write('debug', message, fields),
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields),
  };
}

export function errorFields(error: unknown): { errorType: string; errorCode: string | undefined } {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  return { errorType: error instanceof Error ? error.name : typeof error, errorCode: code };
}

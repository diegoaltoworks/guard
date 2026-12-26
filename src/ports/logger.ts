/** LOGGER PORT: writes one structured line. If it throws, the guard carries on. */
export interface LoggerPort {
  log(line: LogLine): void;
}

/**
 * debug: each gate. info: ordinary outcomes. warn: blocks, bans, bursts and protection.
 * error: something the guard depends on broke.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogLine {
  readonly level: LogLevel;
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

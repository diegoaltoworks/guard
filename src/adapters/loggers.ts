import type { LoggerPort, LogLevel } from '../ports/logger.js';

const order: LogLevel[] = ['debug', 'info', 'warn', 'error'];

/** One JSON object per line, to stdout by default. */
export function jsonLogger({
  level = 'info',
  write = ({ line }) => void process.stdout.write(`${line}\n`),
}: {
  readonly level?: LogLevel;
  readonly write?: (what: { readonly line: string }) => void;
} = {}): LoggerPort {
  return {
    log({ level: at, message, fields }) {
      if (order.indexOf(at) < order.indexOf(level)) return;
      const { error, ...rest } = fields;
      const cause =
        error === undefined
          ? {}
          : {
              error:
                error instanceof Error
                  ? { name: error.name, message: error.message }
                  : typeof error === 'string'
                    ? error
                    : JSON.stringify(error),
            };
      write({
        line: JSON.stringify({
          time: new Date().toISOString(),
          level: at,
          message,
          ...rest,
          ...cause,
        }),
      });
    },
  };
}

// eslint-disable-next-line no-restricted-syntax -- somebody else's
type PinoMethod = (fields: Record<string, unknown>, message: string) => void;

/** Adapter for pino, and others called as `logger.info(fields, message)`. */
export function fromPino({
  logger,
}: {
  readonly logger: Readonly<Record<LogLevel, PinoMethod>>;
}): LoggerPort {
  return {
    log({ level, message, fields: { error, ...fields } }) {
      // pino formats errors under `err`.
      logger[level](error === undefined ? fields : { ...fields, err: error }, message);
    },
  };
}

/** The part of winston this adapter uses. */
export interface WinstonLike {
  // eslint-disable-next-line no-restricted-syntax -- somebody else's
  log(level: string, message: string, fields: Record<string, unknown>): unknown;
}

/** Adapter for winston, and others called as `logger.log(level, message, fields)`. */
export function fromWinston({ logger }: { readonly logger: WinstonLike }): LoggerPort {
  return { log: ({ level, message, fields }) => void logger.log(level, message, { ...fields }) };
}

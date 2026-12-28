/**
 * LIMITER PORT (optional): hand plain attempt counting to another library.
 *
 * Must be atomic. Throw on failure; never report a failure as `ok`.
 */
export interface LimiterPort {
  count(what: {
    readonly key: string;
  }): Promise<{ readonly ok: boolean; readonly retryMs: number }>;
}

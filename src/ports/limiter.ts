/**
 * LIMITER PORT (optional): hand plain attempt counting to another library.
 *
 * Must be atomic. Throw on failure; never report a failure as `ok`.
 */
export interface LimiterPort {
  /**
   * What it counts, and how much it allows. Two that share an id are taken for the same limiter, on
   * any server, so a challenge that was counted in one is not counted in the other. Without an id,
   * only the same object is.
   */
  readonly id?: string | undefined;
  count(what: {
    readonly key: string;
  }): Promise<{ readonly ok: boolean; readonly retryMs: number }>;
}

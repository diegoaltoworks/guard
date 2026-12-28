/**
 * STORAGE PORT
 *
 * Implement this to keep state anywhere: memory, Redis, a SQL database.
 *
 * The core relies on the adapter for these guarantees:
 *  1. Every method is atomic, across every process sharing the storage.
 *     Use whatever fits: a Lua script, a transaction with row locks, a mutex.
 *  2. Expired data behaves as if it were gone, even if not yet deleted.
 *  3. Errors are thrown, never swallowed. The core decides what a failure means.
 *
 * Check an adapter with `storageContract` from "@diegoaltoworks/guard/testing".
 */
export interface LadderStep {
  readonly kind: 'wait' | 'challenge' | 'block' | 'ban';
  /** 0 for a challenge, and for a ban that never ends. */
  readonly ms: number;
}

export interface Window {
  readonly key: string;
  /** Counted once, from when it was last seen. */
  readonly member: string;
  readonly windowMs: number;
  readonly max: number;
  readonly onHit: 'wait' | 'escalate' | 'protect';
  readonly protectMs: number;
}

export interface JudgeInput {
  /**
   * check: only report a ban or block.
   * peek: report any active penalty, and change nothing.
   * request: apply any active penalty, else count against every window.
   * strike: apply any active penalty, else move up the ladder.
   * exhausted: as strike, but an active challenge moves up too, because it was failed.
   * failure: count a failure, and act when a window reaches max.
   */
  readonly mode: 'check' | 'peek' | 'request' | 'strike' | 'exhausted' | 'failure';
  /** Opaque strings. The {braced} part is shared by everything in one input. */
  readonly keys: {
    readonly ban: string;
    readonly block: string;
    readonly protect: string;
    readonly strikes: string;
    readonly wait: string;
    readonly challenge: string;
    readonly ignored: string;
    readonly persisted: string;
  };
  readonly windows: readonly Window[];
  /** With no steps, nobody is penalised: windows are only counted. */
  readonly ladder: readonly LadderStep[];
  /** Ignored penalties within `burstMs` before jumping ahead. 0 turns it off. */
  readonly burst: number;
  readonly burstMs: number;
  /** Requests that ignore a challenge within `persistMs` before a strike. 0 turns it off. */
  readonly persist: number;
  readonly persistMs: number;
  /** How long strikes and an unanswered challenge are remembered. */
  readonly memoryMs: number;
}

export interface Judgement {
  /** limited: a window is full, with no penalty. protect: only in failure mode. */
  readonly state: 'ok' | 'limited' | 'protect' | LadderStep['kind'];
  /** True if this call caused the penalty. */
  readonly started: boolean;
  /** 0 when unknown or endless. */
  readonly retryMs: number;
  readonly protected: boolean;
  /** True if ignoring a penalty caused this one. */
  readonly burst: boolean;
}

export type TryResult =
  /** issued: `markIssued` was called for it. */
  | { readonly state: 'ok'; readonly last: boolean; readonly issued: boolean }
  /** changed: it was issued for another intent. No try is used. */
  | { readonly state: 'changed' | 'exhausted' | 'missing' };

export interface StoragePort {
  /**
   * Judges one signal in one atomic step. In order:
   *  1. An active ban, then block, is returned.
   *  2. An active wait or challenge is returned (request, strike). Each such call
   *     adds to `ignored`; reaching `burst` applies the first block or ban step and
   *     sets the strikes to match. A request that ignores a challenge also adds to
   *     `persisted`; reaching `persist` strikes. Time passing never strikes.
   *  3. Windows are taken in order. A member already inside is not recounted, but its
   *     time starts again. If full:
   *     `wait` returns limited; `escalate` drops the oldest entry and strikes;
   *     `protect` sets protection and carries on.
   *  A strike adds one and applies that ladder step, repeating the last. Applying a
   *  step clears any earlier wait, challenge, ignored and persisted count.
   */
  judge(input: JudgeInput): Promise<Judgement>;
  /** Sets a flag. No ttl means it never expires. */
  put(flag: { readonly key: string; readonly ttlMs?: number | undefined }): Promise<void>;
  /** Keys share their {braced} part. */
  remove(what: { readonly keys: readonly string[] }): Promise<void>;
  /** Takes one member back out of a window. */
  uncount(what: { readonly key: string; readonly member: string }): Promise<void>;
  /** The key is new every time, so there is never one there already. */
  createChallenge(challenge: {
    readonly key: string;
    readonly intentHash: string;
    readonly ttlMs: number;
  }): Promise<void>;
  /** Records that the challenge reached somebody. Until then, no answer to it is right. Does nothing if it is gone. */
  markIssued(challenge: { readonly key: string }): Promise<void>;
  /** The hash of the intent a live challenge was issued for, or null. */
  challengeIntent(challenge: { readonly key: string }): Promise<string | null>;
  /** Uses up one try before the answer is checked, so parallel answers can't exceed the limit. An exhausted one is not counted. */
  tryChallenge(attempt: {
    readonly key: string;
    readonly intentHash: string;
    readonly maxTries: number;
  }): Promise<TryResult>;
  /** Swaps the challenge for a grant for the same intent. Only one call can win. The keys share their {braced} part. */
  passChallenge(pass: {
    readonly key: string;
    readonly grantKey: string;
    readonly grantMs: number;
  }): Promise<boolean>;
  /** Makes a grant without a challenge. The key is new every time. */
  createGrant(grant: {
    readonly key: string;
    readonly intentHash: string;
    readonly ttlMs: number;
  }): Promise<void>;
  /** Age in ms of the grant for this intent, or null. */
  grantAge(grant: { readonly key: string; readonly intentHash: string }): Promise<number | null>;
  /** If this intent got its grant less than `maxAgeMs` ago, deletes the grant and returns true. Only one call can win. */
  redeemGrant(grant: {
    readonly key: string;
    readonly intentHash: string;
    readonly maxAgeMs: number;
  }): Promise<boolean>;
}

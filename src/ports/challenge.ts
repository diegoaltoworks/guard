import type { ActionName, MetadataOf, ResourceOf, Signals } from '../core/types.js';

/**
 * CHALLENGE PORT: how to ask a caller to prove themselves, and check the answer.
 *
 * `signals` are there so a message can say where the request came from. They may differ
 * between `issue` and `verify`.
 *
 * The guard decides when to challenge, and handles expiry, tries, single use,
 * issue limits and grants. An adapter only issues and verifies.
 * It may keep the expected answer wherever it likes, keyed by `id`.
 */
export interface ChallengePort {
  /**
   * Find who to ask, from the resource and the subject, and send them the challenge. Look the
   * address up in your own records, never in anything the caller sent. Answer false if there
   * is nobody to ask, or if the details in `metadata` are wrong. Throw if sending fails.
   * No answer to the challenge is right until this has answered true.
   */
  issue(what: {
    readonly challenge: IssuedChallenge;
    readonly signals: Readonly<Signals>;
    readonly expiresInMs: number;
  }): Promise<boolean>;
  /**
   * True only if `answer` is right for this exact challenge. Throw if you can't tell. There is no
   * need to use the answer up: the guard lets one through, once.
   */
  verify(what: {
    readonly challenge: IssuedChallenge;
    readonly signals: Readonly<Signals>;
    readonly answer: string;
  }): Promise<boolean>;
  /**
   * Optional. The challenge was passed and can't be answered again, so whatever was kept for it can
   * go. It is not called for one that runs out of time or tries. Nothing waits for it, and a
   * failure changes nothing.
   */
  forget?(what: { readonly challenge: IssuedChallenge }): Promise<void>;
}

interface AnyChallenge {
  /** Random and unique to this challenge. The caller knows it too, so it is not a secret. */
  readonly id: string;
  readonly subject: string;
}

/** Check `action` first, and `metadata` is then exactly what you declared for it. */
export type IssuedChallenge<A extends string = ActionName> = A extends string
  ? AnyChallenge & {
      readonly action: A;
      /** The kind of thing, e.g. "account". */
      readonly resource: ResourceOf<A>;
      /** Here so the message can say exactly what is being approved. */
      readonly metadata: MetadataOf<A>;
    }
  : never;

/*
 * REGISTRY: say once what your system has, and it is checked everywhere.
 *
 *   declare module '@diegoaltoworks/guard' {
 *     interface Actions {
 *       withdraw: { resource: 'account'; metadata: { amount: number } };
 *     }
 *     interface Signals { partner?: string | undefined }
 *     interface Challenges { emailCode: true }
 *     interface Limiters { global: true }
 *   }
 */

/** Your actions, each with its resource and its metadata. Until you add one, any name is allowed. */
export interface Actions {}
/** The names you give to challenge ports. Until you add one, any name is allowed. */
export interface Challenges {}
/** The names you give to limiter ports. Until you add one, any name is allowed. */
export interface Limiters {}

/**
 * Who is asking, and from where. Every fact the guard counts by lives here, and nowhere else.
 * Collect them in one place in your server and pass the same object to every call.
 */
export interface Signals {
  /** An id you issued to this device, e.g. in a signed cookie. */
  device?: string | undefined;
  /** The caller's address, as seen by a proxy you trust. */
  ip?: string | undefined;
  /** The User-Agent header. Easy to change, so never enough alone. */
  userAgent?: string | undefined;
  /** The host name the request came in on, e.g. "www.example.com". */
  hostname?: string | undefined;
  /** Which of your apps is calling, e.g. "web" or "ios". */
  client?: string | undefined;
  /** How it reached you, e.g. "online", "call-centre" or a partner's name. */
  channel?: string | undefined;
}

type NameIn<Registry> = [keyof Registry] extends [never] ? string : Extract<keyof Registry, string>;
export type ActionName = NameIn<Actions>;
export type ChallengeName = NameIn<Challenges>;
export type LimiterName = NameIn<Limiters>;

/**
 * What can be counted: a signal, "ipAgent" for an ip and userAgent together, "subject" for the
 * thing itself, or "action" for everyone.
 */
export type Per = Extract<keyof Signals, string> | 'ipAgent' | 'subject' | 'action';

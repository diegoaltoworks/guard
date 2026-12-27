/** What somebody wants to do, and who is asking. */
import type { ActionName, Actions, Signals } from './registry.js';

/** Plain JSON. Anything else, such as a Date or undefined, can't be hashed faithfully. */
export type Json =
  string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };
/** The particulars of one action, such as an amount. */
export type Metadata = Readonly<Record<string, Json>>;
/** T, with anything that isn't plain JSON made impossible to supply. */
export type Plain<T> = T extends string | number | boolean | null
  ? T
  : T extends
        | ((...args: never[]) => unknown)
        | Date
        | RegExp
        | Error
        | ReadonlyMap<unknown, unknown>
        | ReadonlySet<unknown>
        | Promise<unknown>
        | bigint
        | symbol
        | undefined
    ? never
    : { readonly [K in keyof T]: Plain<Exclude<T[K], undefined>> };

interface AnyIntent {
  /** Which one, e.g. an account's id. */
  readonly subject: string;
}

interface ActionPart<A, Resource> {
  /**
   * The kind of thing the subject is, e.g. "account", "order" or "payment". A classifier,
   * not an identifier: letters, digits, `-` and `_`. Also a metric label.
   */
  readonly resource: Resource;
  /** What is being done, e.g. "change". Picks the strategy. A metric label, so use fixed names, never ids. */
  readonly action: A;
}
interface MetadataPart<M> {
  /**
   * The particulars that must not change, e.g. an amount. Hashed, never stored, so a
   * challenge passed with one set is useless for any other. Leave out what varies by
   * itself, such as the time.
   */
  readonly metadata: M;
}

export type ResourceOf<A extends string> = A extends keyof Actions
  ? Actions[A] extends { resource: infer R extends string }
    ? R
    : string
  : string;
/** What you declared for this action. No metadata, if you declared none. */
export type MetadataOf<A extends string> = A extends keyof Actions
  ? Actions[A] extends { metadata: infer M }
    ? Plain<M>
    : Readonly<Record<string, never>>
  : Metadata;

/**
 * One thing somebody wants to do, and nothing else: exactly what gets hashed. For an action in `Actions`, the resource and metadata are
 * exactly what you declared.
 */
export type Intent<A extends string = ActionName> = A extends keyof Actions
  ? AnyIntent &
      ActionPart<A, ResourceOf<A>> &
      (Actions[A] extends { metadata: infer M }
        ? MetadataPart<Plain<M>>
        : Partial<MetadataPart<undefined>>)
  : AnyIntent & ActionPart<A, string> & Partial<MetadataPart<Metadata | undefined>>;

/** Who is asking, and how to trace it. Passed beside the intent, because none of it is part of what is approved. */
export interface Asker {
  /**
   * Who is asking, and from where. Not hashed, because these can change between calls: a phone
   * moves from wifi to mobile. Pass every one that a limit or an escalation names.
   */
  readonly signals?: Readonly<Signals> | undefined;
  /** Passed through to events, e.g. a trace or request id. */
  readonly correlationId?: string | undefined;
}

/** What a function in a strategy is given. */
export interface From<A extends string = ActionName> {
  readonly intent: Readonly<Intent<A>>;
  readonly signals: Readonly<Signals>;
}

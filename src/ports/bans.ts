import type { Per } from '../core/types.js';

/** BANS PORT (optional): a durable ban list, e.g. your database. */
export type BansPort = (who: { readonly signal: Per; readonly value: string }) => Promise<boolean>;

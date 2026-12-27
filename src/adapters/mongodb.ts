import { isRecord } from '../shared/typed.js';
import type { StoragePort } from '../ports/storage.js';
import { byVersion, storageFrom } from './storage.js';

/** What the collection holds: `db.collection<GuardRecord>('guard_state')`. */
export interface GuardRecord {
  _id: string;
  state: string;
  version: string;
  /** For a TTL index. Null if it holds something that never expires, such as a ban with no end. */
  expiresAt: Date | null;
}

/* eslint-disable no-restricted-syntax -- somebody else's */
interface Confirmed {
  writeConcern: { w: 'majority' };
}
/** The part of a "mongodb" collection this adapter uses. */
export interface MongoCollection {
  findOne(
    filter: { _id: string },
    options: { readPreference: 'primary' },
  ): Promise<GuardRecord | null>;
  insertOne(record: GuardRecord, options: Confirmed): Promise<unknown>;
  replaceOne(
    filter: { _id: string; version: string },
    record: Omit<GuardRecord, '_id'>,
    options: Confirmed,
  ): Promise<{ matchedCount: number }>;
}
/* eslint-enable no-restricted-syntax */

/** A write that only one server has can be lost when another takes over. */
const confirmed: Confirmed = { writeConcern: { w: 'majority' } };
const DUPLICATE = 11_000;

/**
 * State in MongoDB, one document for each step. To have old ones deleted, add a TTL index:
 *
 *   collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
 */
export function mongoStorage({
  collection,
  timeoutMs,
}: {
  readonly collection: MongoCollection;
  /** How long one step may take in all, with any waiting and trying again. Default 5000. */
  readonly timeoutMs?: number;
}): StoragePort {
  return storageFrom({
    update: byVersion({
      timeoutMs,
      async read({ id }) {
        const found = await collection.findOne({ _id: id }, { readPreference: 'primary' });
        return found ? { text: found.state, version: found.version } : undefined;
      },
      async save({ id, text, version, was, expiresAt }) {
        const record = {
          state: text,
          version,
          expiresAt: expiresAt === null ? null : new Date(expiresAt),
        };
        if (was !== undefined)
          return (
            (await collection.replaceOne({ _id: id, version: was }, record, confirmed))
              .matchedCount === 1
          );
        try {
          await collection.insertOne({ _id: id, ...record }, confirmed);
          return true;
        } catch (error) {
          if (isRecord(error) && error['code'] === DUPLICATE) return false;
          throw error;
        }
      },
    }),
  });
}

/** For writing your own storage. See docs/guides/write-a-storage-adapter.md */
export { byVersion } from './storage/by-version.js';
export type { VersionedRow, Versions } from './storage/by-version.js';
export { storageFrom } from './storage/storage-from.js';
export type { Changed, Row, Step, Update } from './storage/update.js';

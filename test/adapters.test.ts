import { memoryStorage } from '../src/adapters/memory.js';
import { storageContract } from '../src/testing/storage-contract.js';

storageContract({ name: 'memory', open: () => memoryStorage() });

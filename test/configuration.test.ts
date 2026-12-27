/** Configuration that the guard refuses to start with. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import { secret } from './setup.js';

const limits = [{ per: 'ip', max: 5, window: '1m' }] as const;

it('rejects unsafe configuration', () => {
  const by = localIssuer({ secret, send: async () => true });
  // Flags and plain JavaScript can hold anything, so these skip the types on purpose.
  const make =
    (s: Record<string, unknown>, key = secret) =>
    () =>
      createGuard({
        storage: memoryStorage(),
        secret: key,
        strategies: { s: { level: 'open', limits, ...s } as never },
      });
  assert.doesNotThrow(make({ level: 'sensitive', challenge: { by } }));
  assert.throws(make({ level: 'sensitive' }));
  assert.throws(make({ level: 'other' }));
  assert.throws(make({ challenge: {} }));
  assert.throws(make({ limits }, 'short'));
  assert.throws(make({ limits: [] }));
  assert.throws(make({ limit: limits }), /unknown field "limit" in the strategy/);
  assert.throws(
    make({ limits: [{ ...limits[0], onhit: 'wait' }] }),
    /unknown field "onhit" in a limit/,
  );
  assert.throws(make({ challenge: { by, maxTry: 3 } }), /unknown field "maxTry"/);
  assert.throws(
    make({ challenge: { by, issues: { max: 2, window: '1h', perSource: 3 } } }),
    /more issues than there are/,
  );
  assert.throws(
    make({ challenge: { by, issues: { max: 2, window: '1h', perSource: 0 } } }),
    /perSource/,
  );
  assert.throws(make({ limits: [{ ...limits[0], protectFor: '1h' }] }), /does not protect/);
  assert.throws(make({ escalation: { ip: { steps: ['ban'], shared: 'yes' } } }), /true or false/);
  for (const junk of [null, 'x', 3, []]) assert.throws(make({ limits: [junk] }));
  for (const junk of [null, 'x', 3, []]) assert.throws(make({ challenge: junk }));
  assert.throws(make({ limits: [{ per: 'ip', max: 0, window: '1m' }] }));
  assert.throws(make({ level: 'sensitive', challenge: { by }, onStorageError: 'allowed' }));
  assert.throws(make({ limits: [{ ...limits[0], onHit: 'escalate' }] }));
  assert.throws(make({ limits: [{ ...limits[0], onHit: 'protect' }] }));
  assert.throws(make({ limits: [{ ...limits[0], count: 'failures' }] }));
  assert.throws(make({ limits, escalation: { ip: { steps: ['challenge'] } } }));
  assert.throws(make({ limits, escalation: { ip: { steps: ['block soon'] } } }));
});

/** Bans and blocks set by hand. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { base, limits, onEachStore, setup } from './setup.js';

onEachStore(({ storage }) => {
  it('an action or a subject can be blocked by name', async () => {
    const { guard } = setup(storage, { pay: { limits }, look: { limits } });
    const may = async (action: 'pay' | 'look', subject = 'r1') =>
      (await guard.request({ ...base, action, subject })).allowed;
    await guard.block({ signal: 'action', value: 'pay', duration: '1h' });
    assert.deepEqual([await may('pay'), await may('look')], [false, true]);
    await guard.unblock({ signal: 'action', value: 'pay' });
    await guard.block({ signal: 'subject', value: 'order:r1', duration: '1h' });
    assert.deepEqual([await may('pay'), await may('pay', 'r2')], [false, true]);
  });

  it('bans stop request and respond', async () => {
    const { guard, sent } = setup(storage, { pay: { limits, challenge: {} } });
    const c = { ...base, action: 'pay' as const };
    await guard.request(c);
    await guard.ban({ signal: 'ip', value: '1.1.1.1' });
    const denied = { allowed: false };
    assert.deepEqual(await guard.request(c), denied);
    assert.deepEqual(await guard.respond({ ...c, answer: sent[0]!.code }), denied);
    await guard.unban({ signal: 'ip', value: '1.1.1.1' });
    assert.equal((await guard.respond({ ...c, answer: sent[0]!.code })).allowed, true);
  });
});

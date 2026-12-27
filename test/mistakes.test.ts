/** Mistakes in the calling code. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { localIssuer } from '../src/adapters/local-issuer.js';
import { memoryStorage } from '../src/adapters/memory.js';
import { createGuard } from '../src/index.js';
import { base, secret, setup } from './setup.js';

const limits = [{ per: 'ip', max: 5, window: '1m' }] as const;

it('rejects an intent it cannot hash faithfully', async () => {
  const { guard } = setup(memoryStorage(), { pay: { limits } });
  const bad = (more: object) =>
    assert.rejects(guard.request({ ...base, action: 'pay', ...more } as never));
  await bad({ metadata: { amount: undefined } });
  await bad({ metadata: { amount: NaN } });
  await bad({ metadata: { list: new Array(3) } });
  await bad({ metadata: { at: new Date() } });
  await bad({ metadata: 'text' });
  await bad({ action: { name: 'pay' } });
  await bad({ action: 'unknown' });
  await bad({ subject: '' });
  await bad({ resource: undefined });
  await bad({ resource: 'order:N123' });
  await bad({ signals: { subject: 'x' } });
  await bad({ signals: null });
  await bad({ contact: 'a@example.com' });
  await bad({ challenge: { id: 'x' } });
  const { raw } = setup(memoryStorage(), { pay: { limits } });
  await assert.rejects(raw.request({ ...base, action: 'pay' } as never), /by name/);
  assert.equal(
    (await guard.request({ ...base, action: 'pay', metadata: { a: [1, { b: null }] } })).allowed,
    true,
  );
});

describe('mistakes in a call', () => {
  const strategies = {
    look: { level: 'open', limits: [{ per: 'ip', max: 5, window: '1m' }] },
  } as const;
  const make = () => createGuard({ storage: memoryStorage(), secret, strategies });

  it('refuses a subject that is not text, because all objects would read the same', async () => {
    for (const subject of [{ id: 1 }, ['a'], 42, null]) {
      const intent = { resource: 'order', subject, action: 'look' } as never;
      await assert.rejects(make().request({ intent, signals: { ip: '1' } }), /subject/);
    }
  });
  it('rejects a bad duration, and never throws before there is a promise', async () => {
    const guard = make();
    for (const call of [
      () => guard.ban({ signal: 'ip', value: '1', duration: 'soon' as never }),
      () => guard.block({ signal: 'ip', value: '1', duration: undefined as never }),
    ])
      await call().then(
        () => assert.fail('it was accepted'),
        (error: unknown) => assert.match(String(error), /Invalid duration/),
      );
  });
  it('says what is wrong with a secret that is not set', () => {
    const missing = process.env.NOT_SET!;
    const send = async () => true;
    assert.throws(
      () => createGuard({ storage: memoryStorage(), secret: missing, strategies }),
      /32 characters/,
    );
    assert.throws(() => localIssuer({ secret: missing, send }), /32 characters/);
  });
});

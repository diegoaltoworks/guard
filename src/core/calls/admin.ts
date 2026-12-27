/** Bans and blocks set by hand or by your own code. */
import type { AdminCall } from '../../ports/events.js';
import type { StoragePort } from '../../ports/storage.js';
import { toMs } from '../../shared/duration.js';
import { OutOfTime, startTimeLimit } from '../../shared/time-limit.js';
import type { Keys } from '../keys.js';
import { startStopwatch } from '../report.js';
import type { Emit } from '../report.js';
import type { Guard, Per } from '../types.js';

interface Parts {
  readonly storage: StoragePort;
  readonly keys: Keys;
  readonly emit: Emit;
  readonly timeoutMs: number | undefined;
}
interface Who {
  readonly signal: Per;
  readonly value: string;
}

export function createAdmin({
  storage,
  keys,
  emit,
  timeoutMs,
}: Parts): Pick<Guard, 'ban' | 'unban' | 'block' | 'unblock'> {
  async function reported(call: AdminCall, signal: Per, change: () => Promise<void>) {
    const elapsed = startStopwatch();
    const event = { action: 'admin', mode: 'enforce', call, signal } as const;
    const time = startTimeLimit(timeoutMs);
    try {
      await time.within(change());
    } catch (error) {
      const detail = error instanceof OutOfTime ? 'timeout' : 'storage_error';
      const failure = { outcome: 'error', detail, error } as const;
      emit({ ...event, ...failure, durationMs: elapsed() });
      throw error;
    } finally {
      time.end();
    }
    emit({ ...event, outcome: 'done', durationMs: elapsed() });
  }

  const put = (call: 'ban' | 'block', { signal, value }: Who, ttlMs: number | undefined) =>
    reported(call, signal, () =>
      storage.put({ key: keys.signal({ signal, value, suffix: call }), ttlMs }),
    );
  const remove = (call: 'unban' | 'unblock', suffix: 'ban' | 'block', { signal, value }: Who) =>
    reported(call, signal, () =>
      storage.remove({ keys: [keys.signal({ signal, value, suffix })] }),
    );

  return {
    ban: async ({ duration, ...who }) =>
      put('ban', who, duration === undefined ? undefined : toMs(duration)),
    unban: (who) => remove('unban', 'ban', who),
    block: async ({ duration, ...who }) => put('block', who, toMs(duration)),
    unblock: (who) => remove('unblock', 'block', who),
  };
}

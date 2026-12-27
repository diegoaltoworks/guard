/** A client for one guarded action. No framework: call `render` from whatever you use. */

export type View =
  | { name: 'ready' }
  | { name: 'sending' }
  /** Ask for the code. `wrong` is true after a wrong one. */
  | { name: 'code'; wrong: boolean; challenge: { id: string } }
  /** Count down to `until`, then `ready` follows by itself. */
  | { name: 'wait'; until: number }
  /** `again` is true when the code is finished with, and a new one can be asked for. */
  | { name: 'stopped'; again: boolean }
  /** No answer arrived. The action may have run, so look before trying again. */
  | { name: 'unknown' }
  | { name: 'done' };

export interface GuardedAction {
  /** The person pressed the button. */
  start(): Promise<void>;
  /** The person typed a code. */
  enter(answer: string): Promise<void>;
}

/** A field of an answer, whatever arrived. */
const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null
    ? Object.entries(body).find(([key]) => key === name)?.[1]
    : undefined;

/**
 * `details` must stay the same from the first call to the last. To carry on after a refresh,
 * pass the `challenge` you kept from the `code` view.
 */
export function guardedAction({
  url,
  details,
  render,
  challenge,
}: {
  url: string;
  details: object;
  render: (view: View) => void;
  challenge?: { id: string } | undefined;
}): GuardedAction {
  const frozen = structuredClone(details);
  let view: View = { name: 'ready' };
  const show = (next: View) => {
    view = next;
    render(next);
  };

  async function send(answer?: string) {
    show({ name: 'sending' });
    let status: number;
    let body: unknown;
    let retryAfter: number;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...frozen, challenge: challenge && { ...challenge, answer } }), // undefined fields are left out
      });
      status = response.status;
      body = await response.json().catch(() => null);
      retryAfter = Number(field(body, 'retryAfter') ?? response.headers.get('retry-after')) || 60;
    } catch {
      return void show({ name: 'unknown' });
    }
    if (status === 200) return void show({ name: 'done' });
    const id = field(field(body, 'challenge'), 'id');
    if (status === 202 && typeof id === 'string') {
      challenge = { id };
      return void show({ name: 'code', wrong: answer !== undefined, challenge });
    }
    if (status === 403) return void show({ name: 'stopped', again: answer !== undefined });
    if (status !== 429) return void show({ name: 'unknown' });

    const until = Date.now() + retryAfter * 1000;
    show({ name: 'wait', until });
    // Unlocks the button. It must not send anything by itself. Browsers cap timers at about 24 days.
    setTimeout(
      () => {
        if (view.name === 'wait' && view.until === until) show({ name: 'ready' });
      },
      Math.min(retryAfter * 1000, 2 ** 31 - 1),
    );
  }

  return {
    async start() {
      if (view.name === 'ready' || (view.name === 'stopped' && view.again)) await send();
    },
    async enter(answer) {
      if (view.name === 'code' && answer.trim()) await send(answer.trim());
    },
  };
}

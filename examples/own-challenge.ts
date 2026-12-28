/** Your own challenges: five ways to prove it. Each takes your own services as arguments. See docs/guides/write-a-challenge.md */
import type { ChallengePort, IssuedChallenge } from '@diegoaltoworks/guard';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';

/** Who a challenge is for, from your own records. Never from the request. */
export interface Owner {
  readonly id: string;
  readonly email?: string;
  readonly phone?: string;
}
export type FindOwner = (challenge: IssuedChallenge) => Promise<Owner | undefined>;

/** What the message says is being approved, so the reader can check it is what they asked for. */
const purpose = ({ action, metadata }: IssuedChallenge) =>
  action === 'changeEmail' ? `change your email to ${metadata.newEmail}` : `approve "${action}"`;

/** 1. Local issuer, local delivery: by email, SMS, a chat app or anything else that reaches the owner. */
export const messageIssuer = ({
  secret,
  findOwner,
  sendMessage,
}: {
  readonly secret: string;
  readonly findOwner: FindOwner;
  /** Rejects if it could not be sent. */
  readonly sendMessage: (message: {
    readonly by: string;
    readonly to: string;
    readonly text: string;
  }) => Promise<void>;
}): ChallengePort =>
  localIssuer({
    secret,
    send: async ({ code, challenge }) => {
      const owner = await findOwner(challenge);
      const by =
        challenge.action === 'changeEmail' ? (challenge.metadata.sendBy ?? 'email') : 'email'; // the user's choice, if they made one
      const to = by === 'email' ? owner?.email : owner?.phone;
      if (!to) return false;
      await sendMessage({
        by,
        to,
        text: `Use ${code} to ${purpose(challenge)}. If this wasn't you, don't share it.`,
      });
      return true;
    },
  });

/** 2. Remote issuer: a provider that makes, sends and checks the code itself. */
export const remoteProvider = ({
  findOwner,
  provider,
}: {
  readonly findOwner: FindOwner;
  readonly provider: {
    readonly start: (what: { readonly phone: string; readonly reference: string }) => Promise<void>;
    readonly check: (what: {
      readonly reference: string;
      readonly code: string;
    }) => Promise<boolean>;
  };
}): ChallengePort => ({
  issue: async ({ challenge }) => {
    const owner = await findOwner(challenge);
    if (!owner?.phone) return false;
    await provider.start({ phone: owner.phone, reference: challenge.id });
    return true;
  },
  verify: ({ challenge, answer }) => provider.check({ reference: challenge.id, code: answer }),
});

/** 3. Remote issuer: a service that already does this, with an API of its own. */
export const remoteApi = ({
  url,
  token,
  timeoutMs = 5_000,
}: {
  readonly url: string;
  readonly token: () => Promise<string>;
  readonly timeoutMs?: number;
}): ChallengePort => {
  const post = async (path: string, body: unknown) => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs), // the guard waits for as long as you do
    });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`${path} answered ${String(response.status)}`);
    return (await response.json()) as unknown;
  };
  const says = (body: unknown, status: string) =>
    typeof body === 'object' && body !== null && 'status' in body && body.status === status;
  return {
    issue: async ({ challenge: { id, subject, action }, expiresInMs }) =>
      says(
        await post('/verifications', { reference: id, user: subject, reason: action, expiresInMs }),
        'sent',
      ),
    verify: async ({ challenge: { id }, answer }) =>
      says(await post('/verifications/check', { reference: id, code: answer }), 'approved'),
  };
};

/** 4. An authenticator app. Nothing is sent, so `issue` only says whether there is one to ask. */
export const authenticator = ({
  findOwner,
  secretOf,
  matchStep,
  useStep,
}: {
  readonly findOwner: FindOwner;
  readonly secretOf: (owner: Owner) => Promise<string | undefined>;
  /** From your TOTP library: the time step that the code is right for, if any. */
  readonly matchStep: (what: {
    readonly secret: string;
    readonly code: string;
  }) => number | undefined;
  /** Remember the step in one atomic write. False if it, or a later one, was used: a code works for a while, and only once. */
  readonly useStep: (what: { readonly owner: string; readonly step: number }) => Promise<boolean>;
}): ChallengePort => {
  const find = async (challenge: IssuedChallenge) => {
    const owner = await findOwner(challenge);
    const secret = owner && (await secretOf(owner));
    return owner && secret ? { owner: owner.id, secret } : undefined;
  };
  return {
    issue: async ({ challenge }) => (await find(challenge)) !== undefined,
    verify: async ({ challenge, answer }) => {
      const found = await find(challenge);
      const step = found && matchStep({ secret: found.secret, code: answer });
      return found !== undefined && step !== undefined && useStep({ owner: found.owner, step });
    },
  };
};

/** 5. A yes from somewhere else: a push to their phone, or a colleague. The answer sent back can be any text. */
export const approval = ({
  findOwner,
  ask,
  isApproved,
}: {
  readonly findOwner: FindOwner;
  readonly ask: (what: {
    readonly owner: Owner;
    readonly reference: string;
    readonly purpose: string;
  }) => Promise<void>;
  readonly isApproved: (what: { readonly reference: string }) => Promise<boolean>;
}): ChallengePort => ({
  issue: async ({ challenge }) => {
    const owner = await findOwner(challenge);
    if (!owner) return false;
    await ask({ owner, reference: challenge.id, purpose: purpose(challenge) });
    return true;
  },
  verify: ({ challenge }) => isApproved({ reference: challenge.id }),
});

/** Several of them, when users differ. `pick` must give the same answer for `issue` and `verify`. */
export const pickedBy = ({
  pick,
}: {
  readonly pick: (challenge: IssuedChallenge) => Promise<ChallengePort | undefined>;
}): ChallengePort => ({
  issue: async (what) => (await (await pick(what.challenge))?.issue(what)) ?? false,
  verify: async (what) => (await (await pick(what.challenge))?.verify(what)) ?? false,
  forget: async (what) => (await pick(what.challenge))?.forget?.(what),
});

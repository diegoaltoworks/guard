/**
 * One guard for many apps. Only the guard service has the storage and the secrets. Each app has a
 * token, and may make only the calls listed for it.
 *
 * The step numbers match the drawing in docs/guides/run-guard-as-a-service.md
 */
import type { RequestListener } from 'node:http';
import { createGuard } from '@diegoaltoworks/guard';
import type { Guard, Intent, Result, Signals, StoragePort } from '@diegoaltoworks/guard';
import { appsByToken, guardService } from '@diegoaltoworks/guard/guard-service';
import { localIssuer } from '@diegoaltoworks/guard/local-issuer';
import type { LocalIssuerOptions } from '@diegoaltoworks/guard/local-issuer';

/** The guard service. Run as many copies as you like, all with the same storage and secrets. */
export function createService({
  storage,
  secret,
  codeSecret,
  send,
  tokens,
}: {
  readonly storage: StoragePort;
  readonly secret: string;
  readonly codeSecret: string;
  readonly send: LocalIssuerOptions['send'];
  readonly tokens: { readonly downstream: string; readonly upstream: string };
}): RequestListener {
  const guard = createGuard({
    storage,
    secret,
    strategies: {
      changeEmail: {
        level: 'sensitive',
        limits: [
          { per: 'device', max: 5, window: '1h' },
          { per: 'ip', max: 50, window: '1h' },
        ],
        challenge: { by: localIssuer({ secret: codeSecret, send }) },
      },
    },
  });
  const service = guardService({
    guard,
    appOf: appsByToken({
      apps: [
        {
          name: 'downstream',
          tokens: [tokens.downstream],
          can: { changeEmail: ['request', 'respond'] },
        },
        { name: 'upstream', tokens: [tokens.upstream], can: { changeEmail: ['redeem'] } },
      ],
    }),
    onProblem: ({ status, app, call, error }) =>
      console.warn('guard service', { status, app, call, error }),
  });
  // For the cluster to see that this copy is running. It says nothing about storage.
  return (req, res) => (req.url === '/health' ? void res.writeHead(200).end() : service(req, res));
}

const intentFor = ({
  accountId,
  newEmail,
}: {
  readonly accountId: string;
  readonly newEmail: string;
}): Intent<'changeEmail'> => ({
  resource: 'account',
  subject: accountId,
  action: 'changeEmail',
  metadata: { newEmail },
});

interface Change {
  readonly accountId: string;
  readonly newEmail: string;
  readonly signals: Signals;
}
export interface UpstreamServer {
  readonly changeEmail: (change: Change & { readonly grant: Result['grant'] }) => Promise<Result>;
}

/** The downstream server. `guard` is a `remoteGuard`, but nothing here depends on that. */
export const createDownstream = ({
  guard,
  upstream,
}: {
  readonly guard: Pick<Guard<'changeEmail'>, 'request' | 'respond'>;
  readonly upstream: UpstreamServer;
}) => ({
  async changeEmail({
    challenge,
    ...change
  }: Change & {
    readonly challenge?: { readonly id: string; readonly answer: string };
  }): Promise<Result> {
    const asked = { intent: intentFor(change), signals: change.signals };
    const result = challenge
      ? await guard.respond({ ...asked, challenge }) // step 6
      : await guard.request(asked); // step 2
    if (!result.allowed) return result;
    return upstream.changeEmail({ ...change, grant: result.grant }); // step 8
  },
});

/** The upstream server. It builds the intent itself, from the change that it is about to make. */
export const createUpstream = ({
  guard,
  save,
}: {
  readonly guard: Pick<Guard<'changeEmail'>, 'redeem'>;
  readonly save: (change: {
    readonly accountId: string;
    readonly newEmail: string;
  }) => Promise<void>;
}): UpstreamServer => ({
  async changeEmail({ accountId, newEmail, signals, grant }) {
    const redeemed = await guard.redeem({
      intent: intentFor({ accountId, newEmail }),
      signals,
      grant,
    }); // step 9
    if (!redeemed.allowed) return redeemed;
    await save({ accountId, newEmail }); // step 11
    return { allowed: true };
  },
});

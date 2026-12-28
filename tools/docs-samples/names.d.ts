/** What the samples in the docs take from around them. Libraries have their real types. The rest is an example app. */
import type {
  AnsweredChallenge,
  ActionName,
  ChallengePort,
  Grant,
  Guard,
  GuardEvent,
  GuardOptions,
  Intent,
  IssuedChallenge,
  Limits,
  LiveStrategy,
  Metadata,
  Signals,
  StoragePort,
  Strategy,
} from '@diegoaltoworks/guard';

type SendCode = Parameters<
  typeof import('@diegoaltoworks/guard/local-issuer').localIssuer
>[0]['send'];
type From<Path, Name extends keyof Path> = Path[Name];

declare global {
  // The package
  const createGuard: From<typeof import('@diegoaltoworks/guard'), 'createGuard'>;
  const dynamoStorage: From<typeof import('@diegoaltoworks/guard/dynamodb'), 'dynamoStorage'>;
  const fromPino: From<typeof import('@diegoaltoworks/guard/loggers'), 'fromPino'>;
  const localIssuer: From<typeof import('@diegoaltoworks/guard/local-issuer'), 'localIssuer'>;
  const memoryChallenge: From<typeof import('@diegoaltoworks/guard/memory'), 'memoryChallenge'>;
  const memoryStorage: From<typeof import('@diegoaltoworks/guard/memory'), 'memoryStorage'>;
  const mongoStorage: From<typeof import('@diegoaltoworks/guard/mongodb'), 'mongoStorage'>;
  const mysqlStorage: From<typeof import('@diegoaltoworks/guard/mysql'), 'mysqlStorage'>;
  const openFeatureStrategies: From<
    typeof import('@diegoaltoworks/guard/flags'),
    'openFeatureStrategies'
  >;
  const openTelemetryMetrics: From<
    typeof import('@diegoaltoworks/guard/opentelemetry'),
    'openTelemetryMetrics'
  >;
  const postgresStorage: From<typeof import('@diegoaltoworks/guard/postgres'), 'postgresStorage'>;
  const remoteGuard: From<typeof import('@diegoaltoworks/guard/remote-guard'), 'remoteGuard'>;
  const remoteIssuer: From<typeof import('@diegoaltoworks/guard/remote-issuer'), 'remoteIssuer'>;
  const sqliteStorage: From<typeof import('@diegoaltoworks/guard/sqlite'), 'sqliteStorage'>;
  const storedCode: From<typeof import('@diegoaltoworks/guard/stored-code'), 'storedCode'>;
  type GuardRecord = import('@diegoaltoworks/guard/mongodb').GuardRecord;
  type StrategiesPort<A extends ActionName> = import('@diegoaltoworks/guard').StrategiesPort<A>;
  type LimiterPort = import('@diegoaltoworks/guard').LimiterPort;
  type ChallengePort = import('@diegoaltoworks/guard').ChallengePort;
  type Strategy = import('@diegoaltoworks/guard').Strategy;

  // Libraries
  const DatabaseSync: From<typeof import('node:sqlite'), 'DatabaseSync'>;
  const DynamoDB: From<typeof import('@aws-sdk/client-dynamodb'), 'DynamoDB'>;
  const MongoClient: From<typeof import('mongodb'), 'MongoClient'>;
  const OpenFeature: From<typeof import('@openfeature/server-sdk'), 'OpenFeature'>;
  const Pool: From<typeof import('pg'), 'Pool'>;
  const Redis: From<typeof import('ioredis'), 'Redis'>;
  const metrics: From<typeof import('@opentelemetry/api'), 'metrics'>;
  const mysql: typeof import('mysql2/promise');
  const logger: import('pino').Logger;
  const redis: import('ioredis').Redis;
  const server: import('node:http').Server;
  const guardedAction: From<typeof import('../../examples/client.js'), 'guardedAction'>;

  // One call to a guard
  const guard: Guard;
  const intent: Intent;
  const signals: Signals;
  const challenge: AnsweredChallenge & IssuedChallenge;
  const grant: Grant;
  const metadata: Metadata & { readonly sendBy?: 'email' | 'sms'; readonly newEmail: string };
  const code: string;
  const resource: string;
  const subject: string;
  const action: string;

  // Its configuration. `// ...` in a sample stands for `rest`
  const rest: GuardOptions;
  const storage: StoragePort;
  const limits: Limits;
  const secret: string;
  const token: string;
  const url: string;
  const uri: string;
  const connectionString: string;
  const headers: () => Record<string, string>;
  const emailCode: ChallengePort;
  const smsCode: ChallengePort;
  const local: ChallengePort;
  const remote: ChallengePort;
  const changeEmail: LiveStrategy<'changeEmail'>;
  const strict: Strategy;
  const normal: Strategy;
  const rules: { current(action: string): Strategy };
  const send: SendCode;
  const emailTheOwner: SendCode;
  const remoteDelivery: (to: { url: string; token: string }) => SendCode;

  // The app
  const req: import('node:http').IncomingMessage;
  const device: string;
  const ip: string;
  const accountId: string;
  const account: { readonly id: string };
  const amount: number;
  const changeId: string;
  const newEmail: string;
  const password: string;
  const toCard: string;
  const username: string;
  const withdrawalId: string;
  const addressOf: (who: {
    resource: string;
    subject: string;
    by: unknown;
  }) => Promise<string | undefined>;
  const askForCode: (challenge: { readonly id: string }) => void;
  const callerFrom: (request: typeof req) => { readonly signals: Signals };
  const checkPassword: (given: { username: string; password: string }) => Promise<object | null>;
  const db: {
    insert(table: string, row: object): Promise<void>;
    findById(table: string, id: string): Promise<{ codeHash: string; expiresAt: Date } | undefined>;
    delete(table: string, id: string): Promise<void>;
  };
  const done: () => void;
  const emailQueue: { add(job: object): Promise<void> };
  const findOwner: (
    of: IssuedChallenge,
  ) => Promise<{ email?: string; phone?: string; address?: string } | undefined>;
  const log: { error(error: Error): void };
  const myStorage: (connection: object) => StoragePort;
  const myStore: MyStore;
  const newConnection: () => object;
  const orders: { find(by: { number: string }): Promise<{ readonly shipsToday: boolean }> };
  const pageSomeone: (event: GuardEvent) => void;
  const provider: {
    start(what: { phone: string; reference: string }): Promise<void>;
    check(what: { reference: string; code: string }): Promise<boolean>;
  };
  const refuse: () => void;
  const saveEmail: (email: string) => Promise<void>;
  const sendEmail: (message: { to: string; text: string }) => Promise<void>;
  const sendMessage: (message: { to: string; text: string }) => Promise<void>;
  const tryAgainIn: (seconds: number) => void;
  const upstream: {
    changeEmail(what: {
      accountId: string;
      newEmail: string;
      signals: Signals;
      grant: Grant | undefined;
    }): Promise<unknown>;
  };
  const withdraw: (
    accountId: string,
    amount: number,
    options: { idempotencyKey: string },
  ) => Promise<void>;

  // A page in a browser
  const changeButton: HTMLButtonElement;
  const codeForm: HTMLFormElement;
  const codeInput: HTMLInputElement;
}

type VersionedRow = import('@diegoaltoworks/guard/storage').VersionedRow;
type Save = import('@diegoaltoworks/guard/storage').Versions['save'];

/** A store that can lock a record, or compare its version. */
interface MyStore {
  locked<T>(
    id: string,
    work: (record: {
      readonly text: string | undefined;
      write(what: { text: string; expiresAt: number | null }): Promise<void>;
    }) => Promise<T>,
  ): Promise<T>;
  get(id: string): Promise<VersionedRow | undefined>;
  putIf: Save;
}

/** Which files are pages of the docs site, and what each is called. */
import { readdirSync } from 'node:fs';

export const ROOT = new URL('../..', import.meta.url).pathname;

/** Every page, in the order of the contents. A page in docs/ that is not here stops the build. */
export const GROUPS = [
  [
    'Start',
    [
      'README.md',
      ...['getting-started', 'how-it-works', 'strategies-and-limits', 'escalation'].map(
        (x) => `docs/${x}.md`,
      ),
    ],
  ],
  [
    'Guides',
    [
      'README',
      'choose-a-flow',
      'protect-a-write',
      'protect-an-email-change',
      'protect-a-login-or-lookup',
      'choose-what-to-pass',
      'work-without-a-challenge',
      'build-the-client',
      'handle-every-flow',
      'carry-the-challenge',
      'change-rules-live',
      'vary-rules-by-request',
      'run-guard-as-a-service',
      'run-several-copies',
      'write-a-challenge',
      'local-issuer-remote-delivery',
      'remote-issuer',
      'write-a-storage-adapter',
      'use-rate-limiter-flexible',
    ].map((x) => `docs/guides/${x}.md`),
  ],
  [
    'Reference',
    [
      'README',
      'api',
      'configuration',
      'storage',
      'challenges',
      'guard-service',
      'adapters',
      'metrics',
      'types',
      'every-path',
      'glossary',
    ].map((x) => `docs/reference/${x}.md`),
  ],
  [
    'Example code',
    [
      'quickstart',
      'change-email',
      'login',
      'order',
      'server',
      'client',
      'own-challenge',
      'remote-services',
      'guard-service',
      'registry',
      'env',
    ].map((x) => `examples/${x}.ts`),
  ],
  [
    'Project',
    [
      'SECURITY.md',
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'src/README.md',
      'docs/README.md',
      'docs/decisions/README.md',
      ...readdirSync(ROOT + 'docs/decisions')
        .filter((f) => f !== 'README.md')
        .sort()
        .map((f) => 'docs/decisions/' + f),
    ],
  ],
];
/** Titles for the pages that all start with "Guard" or are called README. */
export const NAMES = {
  'README.md': 'Overview',
  'docs/README.md': 'All the documentation',
  'docs/guides/README.md': 'All guides',
  'docs/reference/README.md': 'All reference pages',
  'docs/decisions/README.md': 'Decision records',
  'src/README.md': 'Inside the source',
};
/** What a page is called in an address: `#guides`, `#ref-api`. */
export const buildPageId = (f) =>
  ({
    'README.md': 'overview',
    'docs/README.md': 'docs',
    'docs/guides/README.md': 'guides',
    'docs/reference/README.md': 'reference',
    'docs/decisions/README.md': 'decisions',
    'src/README.md': 'source',
  })[f] ??
  (f.startsWith('examples/')
    ? 'example-'
    : f.includes('/decisions/')
      ? 'decision-'
      : f.includes('/reference/')
        ? 'ref-'
        : '') +
    f
      .split('/')
      .pop()
      .replace(/\.\w+$/, '')
      .toLowerCase();
export const FILES = GROUPS.flatMap((g) => g[1]);

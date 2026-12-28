# Contributing

You need [Bun](https://bun.com) and Node. Bun installs, tests, lints, formats and checks types, so there is little else to install. `tsc` builds the package.

```sh
bun install
bun run check
```

`bun run check` builds the package, then runs everything below at once. CI runs the same, with Redis. To run one part, run `bun run build` first.

| Command                 | What it does                                                       |
| ----------------------- | ------------------------------------------------------------------ |
| `bun run fmt`           | Formats every file. `fmt:check` only looks                         |
| `bun run lint`          | The linter, with the rules that need types                         |
| `bun run typecheck`     | The types, and what must not compile                               |
| `bun run test`          | The tests, on Bun                                                  |
| `bun run test:examples` | The tests of the examples, against the built package               |
| `bun run test:node`     | Both sets of tests again on Node, which is what the package is for |
| `bun run check:package` | Installs the package as a user would, and imports all of it        |
| `bun run check:docs`    | Links, words and punctuation in the docs                           |
| `bun run check:samples` | Compiles every code sample in the docs                             |

To test Redis yourself:

```sh
REDIS_URL=redis://127.0.0.1:6379 bun run test
```

## Stress tests

```sh
bun run stress
bun run stress:load
```

These need Redis 7 or later installed, or `REDIS_SERVER` set to the path of `redis-server`. They start servers of their own on free ports and never touch yours.

- **`stress/correctness.test.ts`**: several replicas of an app share one Redis, then a Redis Cluster. Limits, tries, codes and grants must come out exact.
- **`stress/failure.test.ts`**: Redis hangs, crashes, fills up and fails over. A sensitive action must refuse.
- **`stress/rules.test.ts`**: Redis judges in Lua, and every other store in TypeScript. The same random calls must get the same answers from both. A failure prints the seed that repeats it.
- **`stress/load.ts`**: steady load. It fails on errors, broken promises, growing memory, or records that never expire. It prints speeds, but never judges them, because they depend on the machine. Set `STRESS_SECONDS` and `STRESS_REPLICAS` to change it.

The other databases need Docker:

```sh
docker compose -f stress/compose.yml up --detach --wait
bun run stress:databases
docker compose -f stress/compose.yml down
```

- **`stress/databases.test.ts`**: the storage contract, the same tests with several replicas, and a connection that is cut or hangs. Set `STRESS_ONLY` to one of `sqlite`, `postgres`, `mysql`, `mongodb` or `dynamodb`. `stress:load` takes it too.

CI runs all of them on every change, with several versions of Redis, and a longer load on Redis every night.

## Rules

- **The core has no dependencies and no state.** Anything outside it is a port.
- **A storage adapter passes `storageContract`.** Add it to `test/adapters.test.ts`, or to `stress/databases.ts` if it needs a server.
- **The judging rules exist twice**, in `src/adapters/shared/rows/judge.ts` and `src/adapters/redis/scripts.ts`. Change both together.
- **`detail` is a label.** Decide by `outcome`, or by a field with a type of its own. The linter checks it.
- **Results stay vague, events stay specific.** Never add a cause to a result, or an identifier to an event.
- **No `any`, and no type assertions in `src`** outside `src/shared/typed.ts`. What comes from outside is `unknown` until it is checked.
- **Everything public takes one object with named fields**, never arguments in order. The linter checks it.
- **A new rule about types gets a line** in `test/types.test.ts` that must not compile.
- **A fix comes with a test** that fails without it.
- **A decision that shapes the package gets a record** in [docs/decisions](docs/decisions/README.md).

## Names

A function starts with a verb, and each verb means one thing. Reach for these first:

| Verb                 | What the function does                                     |
| -------------------- | ---------------------------------------------------------- |
| `create`             | Makes an object with methods                               |
| `build`              | Makes new data from parts, and changes nothing             |
| `read`               | Takes a value out of something that arrived, and checks it |
| `find`               | Looks for something that may not be there                  |
| `require`            | The same, but throws if it isn't there                     |
| `choose`             | Picks from a fixed list                                    |
| `to`                 | Turns one form into another, such as `toMs`                |
| `check`              | Throws on a mistake in the configuration or the code       |
| `is`, `has` or `can` | Answers yes or no                                          |

A function that writes to storage says so, such as `countIssueFrom` or `exchangeForGrant`.

What users import is named for what it is, such as `redisStorage`, or for what it wraps, such as `fromPino`. Renaming one is a breaking change.

## Docs

A change to behaviour carries its docs. `bun run check:docs` checks the links, the anchors, the [glossary](docs/reference/glossary.md) words, plain punctuation and sentence length in each `README.md`.

- **`docs/`** holds the pages everyone should read. **`docs/guides/`** has one job for each page, named for the job. **`docs/reference/`** is for looking things up.
- **A code sample compiles as it is.** Names it takes from around it, such as `saveEmail`, are declared in `tools/docs-samples/names.d.ts`.
- **Say the important thing first**, in plain English. Put detail in the reference, and link to it.
- **Use plain Markdown images.** GitHub's apps can't load the ones inside `<picture>`.

The docs site is built from these same pages by `bun run site`, into `_site`. A push to `main` publishes it to GitHub Pages. Add a new page to the list in `tools/site/pages.mjs`.

Diagrams are drawn by `tools/diagrams.mjs`, and the numbered flows come from `tools/flows.mjs`. [Every path](docs/reference/every-path.md) comes from `tools/map.mjs`. Code samples in the docs use the same step numbers, so change both together. Edit the file, then run `bun run diagrams`. `bun run diagrams:export` then refreshes the copies in `assets/diagrams/svg` and `png`, for slides. It needs Chrome.

## Releasing

1. Move what changed into a new section of [CHANGELOG.md](CHANGELOG.md), headed with the version: `## 0.2.0`.
2. Commit it, then run `npm version minor`, or `patch` or `major`. That sets the version and makes the tag.
3. Run `git push --follow-tags`.

The tag starts [`release.yml`](.github/workflows/release.yml). It runs all of CI, checks that the tag, `package.json` and the changelog agree, publishes to npm, and makes a GitHub release from the changelog.

It uses npm's trusted publishing, so there is no token to keep. The package's settings on npmjs.com name this repository and `release.yml` as its trusted publisher.

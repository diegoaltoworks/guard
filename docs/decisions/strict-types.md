# Types refuse what the guard would refuse

Status: Accepted

## Context

A misspelt name or a missing part in a security rule often fails quietly: the rule is simply not there. Finding that at startup is good. Finding it while typing is better.

## Decision

A strategy, a limit and a result are each a union of the shapes that make sense, so the others do not compile. Names come from four interfaces that you fill in once. The source has no `any` and no assertions, except in one small file of checks. Anything from outside is `unknown` until it has been checked, and a field the guard does not know is an error.

## Consequences

- The compiler settings are the strictest that TypeScript has, and `bun run lint` keeps `any` and assertions out.
- `test/types.test.ts` and `test/registry` hold what must not compile. If a mistake starts to compile, the build fails.
- A flag that carries an extra field is refused.
- A list of limits kept in a variable needs `as const`, or the type `Limits`.

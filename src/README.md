# Source

For people who change the guard. Start at [`core/guard.ts`](core/guard.ts), which joins the parts together.

Each call has a file in [`core/calls/`](core/calls).

| Folder                  | Owns                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| [`core/`](core)         | The decisions, the configuration check, and turning events into metrics and logs |
| [`ports/`](ports)       | The types the core is written against                                            |
| [`shared/`](shared)     | Small helpers that any folder may use                                            |
| [`adapters/`](adapters) | One file for each import. A larger one has a folder of the same name beside it   |
| [`testing/`](testing)   | The contract tests for storage adapters                                          |

Imports point inwards, and the linter checks it:

- **`core/`** uses ports and shared code. It never imports an adapter.
- **`ports/` and `shared/`** use only the public types in `core/types.ts`.
- **`adapters/`** use ports, shared code and those same types. They never reach inside the core. Each takes your client, and imports no library.

`index.ts` exports the core and the port types. Adapters are separate imports.

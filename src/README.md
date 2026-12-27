# Source

The core, its ports and the adapters, for people who change the guard.

Imports point inwards: adapters import ports, and the core imports ports only.

| Folder                  | Owns                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| [`core/`](core)         | The decisions, the configuration check, and turning events into metrics and logs |
| [`ports/`](ports)       | The types the core is written against                                            |
| [`adapters/`](adapters) | One file for each implementation. Each takes a client and imports no library     |
| [`testing/`](testing)   | The contract tests for storage adapters                                          |

`index.ts` exports the core and the port types. Adapters are separate imports.

/** What is in the row now, and the store's own time in ms. No text if there is no such row. */
export interface Row {
  readonly text: string | null | undefined;
  readonly now: number;
}
export interface Changed<T> {
  readonly result: T;
  /** Write this to the row. Undefined when nothing changed, so there is nothing to write. */
  readonly text: string | undefined;
  /** In ms. The row can be deleted after this. Null if something in it never expires. */
  readonly expiresAt: number | null;
}
export interface Step<T> {
  readonly id: string;
  readonly change: (row: Row) => Changed<T>;
}
/**
 * Read the row, call `change`, and write what it gives back, as one step that nothing else can
 * come between. Returns `result`. `change` has no side effects, so it can be run again.
 */
export type Update = <T>(step: Step<T>) => Promise<T>;

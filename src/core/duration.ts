const units: ReadonlyMap<string, number> = new Map([
  ['ms', 1],
  ['s', 1_000],
  ['m', 60_000],
  ['h', 3_600_000],
  ['d', 86_400_000],
]);

/** Takes anything, because a duration can arrive in a flag. Throws unless it is a `Duration`. */
export function toMs(value: unknown): number {
  let ms = typeof value === 'number' ? value : NaN;
  if (typeof value === 'string') {
    const [, amount, unit = ''] = /^(\d+(?:\.\d+)?)(ms|[smhd])$/.exec(value) ?? [];
    ms = Number(amount) * (units.get(unit) ?? NaN);
  }
  if (!Number.isFinite(ms) || ms < 1) throw new Error(`Invalid duration "${String(value)}"`);
  return Math.round(ms);
}

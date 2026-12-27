/** Calls something that only reports. If it fails, nothing else may change. */
export function quietly(report: () => unknown): void {
  try {
    Promise.resolve(report()).catch(() => {});
  } catch {
    /* ignored */
  }
}

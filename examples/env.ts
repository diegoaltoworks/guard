/** A setting that must be there. Better to stop at startup than to run without it. */
export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

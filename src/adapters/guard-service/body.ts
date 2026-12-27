import type { IncomingMessage } from 'node:http';
import { isRecord } from '../../shared/typed.js';

export type Fields = Readonly<Record<string, unknown>>;
export interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly error?: unknown;
}

/** The fields that were sent, or the reply if they can't be used. */
export async function readFields(
  request: IncomingMessage,
  maxBytes: number,
): Promise<{ readonly fields: Fields } | { readonly refusal: Reply }> {
  const text = await readText(request, maxBytes);
  if (text === undefined) return { refusal: { status: 413 } };
  try {
    const fields: unknown = JSON.parse(text);
    return isRecord(fields) ? { fields } : { refusal: { status: 400 } };
  } catch (error) {
    return { refusal: { status: 400, error } };
  }
}

/** Undefined if it is too large. The rest is still read, so the reply gets through. */
async function readText(request: IncomingMessage, maxBytes: number): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size <= maxBytes) chunks.push(bytes);
  }
  return size > maxBytes ? undefined : Buffer.concat(chunks).toString('utf8');
}

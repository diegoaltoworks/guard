export interface Remote {
  /** Base address, e.g. "https://guard.internal". Must be https, except on localhost or with `allowHttp`. */
  url: string;
  /** Called for each request, so tokens can be refreshed. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Default 5000. */
  timeoutMs?: number;
  /** Only where the network itself encrypts and authenticates, such as a service mesh. */
  allowHttp?: boolean;
}

/** The service answered, but not with a 2xx. */
export class HttpError extends Error {
  readonly status: number;
  constructor({ status, name, path }: { readonly status: number; readonly name: string; readonly path: string }) {
    super(`${name} answered ${String(status)} to ${path}`);
    this.status = status;
  }
}

/** Posts JSON to one service, and reads its JSON reply. Never repeats a call: the first may have been received. */
export function poster({ url, headers, timeoutMs = 5_000, allowHttp = false, name }: Remote & { readonly name: string }) {
  const base = new URL(url);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !((local || allowHttp) && base.protocol === 'http:')) {
    throw new Error(`${name} needs an https url`);
  }
  const root = base.href.replace(/\/+$/, '');
  return async ({ path, body }: { readonly path: string; readonly body: unknown }): Promise<unknown> => {
    const response = await fetch(`${root}/${path}`, {
      method: 'POST',
      headers: { ...(await headers?.()), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError({ status: response.status, name, path });
    }
    return response.json();
  };
}

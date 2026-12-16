export class UpstreamError extends Error {
  constructor(
    message: string,
    public status: number | null,
    public host: string
  ) {
    super(message);
  }
}

/** Says who is asking. Yahoo refuses requests that claim to be a browser. */
const USER_AGENT = 'TradeLantern/1.0';

export async function fetchText(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<{ text: string; status: number; headers: Headers }> {
  const host = new URL(url).host;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 12_000);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json,text/plain,*/*', ...(init.headers as Record<string, string>) }
    });
    const text = await res.text();
    return { text, status: res.status, headers: res.headers };
  } catch (e: any) {
    const code = e?.cause?.code || (e?.name === 'AbortError' ? 'TIMEOUT' : e?.message);
    throw new UpstreamError(`Could not reach ${host} (${code})`, null, host);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson<T = any>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { text, status } = await fetchText(url, init);
  const host = new URL(url).host;
  if (status === 429) throw new UpstreamError(`${host} is rate limiting requests`, status, host);
  if (status >= 400) throw new UpstreamError(`${host} answered ${status}`, status, host);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new UpstreamError(`${host} sent something that is not JSON`, status, host);
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<(R | Error)[]> {
  const out: (R | Error)[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx]);
      } catch (e) {
        out[idx] = e as Error;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

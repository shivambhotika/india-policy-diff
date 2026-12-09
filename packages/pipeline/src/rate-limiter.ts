export interface RateLimiterOptions {
  /** Minimum delay in milliseconds between consecutive requests to the SAME host. Default: 1500ms. */
  minDelayMs?: number;
  /** Maximum retries on HTTP 429 / 5xx responses. Default: 2. */
  maxRetries?: number;
  /** Polite User-Agent identifying this open-source project. */
  userAgent?: string;
}

/**
 * Per-host polite rate limiter: allows different regulator portals (e.g. RBI, SEBI, EPFO)
 * to be queried concurrently while guaranteeing consecutive requests to the same host
 * are always spaced by at least `minDelayMs`.
 */
export class PoliteRateLimiter {
  private readonly hostQueues = new Map<string, Promise<void>>();
  private readonly lastRequestByHost = new Map<string, number>();
  readonly minDelayMs: number;
  readonly maxRetries: number;
  readonly userAgent: string;

  constructor(options: RateLimiterOptions = {}) {
    this.minDelayMs = options.minDelayMs ?? 1500;
    this.maxRetries = options.maxRetries ?? 2;
    this.userAgent =
      options.userAgent ??
      "india-policy-diff/0.2 (+https://github.com/shivambhotika/india-policy-diff; polite-sync)";
  }

  private getHostKey(url?: string): string {
    if (!url) return "__default__";
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "__default__";
    }
  }

  async waitTurn(url?: string): Promise<void> {
    const host = this.getHostKey(url);
    const previous = this.hostQueues.get(host) ?? Promise.resolve();

    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.hostQueues.set(host, previous.then(() => next));

    await previous;
    try {
      const lastAt = this.lastRequestByHost.get(host) ?? 0;
      const now = Date.now();
      const elapsed = now - lastAt;
      if (lastAt > 0 && elapsed < this.minDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, this.minDelayMs - elapsed));
      }
      this.lastRequestByHost.set(host, Date.now());
    } finally {
      release();
    }
  }

  async fetch(
    url: string,
    init: RequestInit = {},
    fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  ): Promise<Response> {
    let attempt = 0;
    while (true) {
      await this.waitTurn(url);
      const headers = new Headers(init.headers);
      if (!headers.has("user-agent")) {
        headers.set("user-agent", this.userAgent);
      }

      const response = await fetchImpl(url, { ...init, headers });
      if ((response.status === 429 || response.status >= 500) && attempt < this.maxRetries) {
        attempt += 1;
        const backoffMs = this.minDelayMs * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      return response;
    }
  }
}

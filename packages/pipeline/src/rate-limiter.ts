export interface RateLimiterOptions {
  /** Minimum delay in milliseconds between consecutive requests. Default: 1500ms. */
  minDelayMs?: number;
  /** Maximum retries on HTTP 429 / 5xx responses. Default: 2. */
  maxRetries?: number;
  /** Polite User-Agent identifying this open-source project. */
  userAgent?: string;
}

export class PoliteRateLimiter {
  private lastRequestAt = 0;
  readonly minDelayMs: number;
  readonly maxRetries: number;
  readonly userAgent: string;

  constructor(options: RateLimiterOptions = {}) {
    this.minDelayMs = options.minDelayMs ?? 1500;
    this.maxRetries = options.maxRetries ?? 2;
    this.userAgent =
      options.userAgent ??
      "india-policy-diff/0.1 (+https://github.com/india-policy-diff/india-policy-diff; polite-sync)";
  }

  async waitTurn(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestAt;
    if (this.lastRequestAt > 0 && elapsed < this.minDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, this.minDelayMs - elapsed));
    }
    this.lastRequestAt = Date.now();
  }

  async fetch(
    url: string,
    init: RequestInit = {},
    fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  ): Promise<Response> {
    let attempt = 0;
    while (true) {
      await this.waitTurn();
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

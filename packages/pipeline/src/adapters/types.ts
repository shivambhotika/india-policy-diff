import type { Regulator } from "@india-policy-diff/schema";
import type { PoliteRateLimiter } from "../rate-limiter.js";

export interface DiscoveredCircular {
  regulator: Regulator;
  circularNumber: string;
  title: string;
  date: string;
  sourceUrl: string;
  /** Local fixture file path when running in offline fixture replay mode. */
  fixturePath?: string;
}

export interface FetchedDocument {
  bytes: Uint8Array;
  filenameHint: string;
}

export interface AdapterContext {
  offline: boolean;
  fixturesDir: string;
  rateLimiter: PoliteRateLimiter;
  fetchImpl?: typeof globalThis.fetch;
  limit?: number;
}

export interface RegulatorAdapter {
  readonly regulator: Regulator;
  readonly displayName: string;
  readonly listingUrl: string;
  listCirculars(ctx: AdapterContext): Promise<DiscoveredCircular[]>;
  fetchDocument(circular: DiscoveredCircular, ctx: AdapterContext): Promise<FetchedDocument>;
}

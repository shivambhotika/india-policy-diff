import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Regulator } from "@india-policy-diff/schema";
import type {
  AdapterContext,
  DiscoveredCircular,
  FetchedDocument,
  RegulatorAdapter,
} from "./types.js";

interface FixtureIndexItem {
  circular_number: string;
  title: string;
  date: string;
  source_url: string;
  file: string;
}

export abstract class BaseRegulatorAdapter implements RegulatorAdapter {
  abstract readonly regulator: Regulator;
  abstract readonly displayName: string;
  abstract readonly listingUrl: string;

  /** Parse live listing HTML/XML from the regulator portal into DiscoveredCircular items. */
  protected abstract parseListingHtml(html: string): DiscoveredCircular[];

  async listCirculars(ctx: AdapterContext): Promise<DiscoveredCircular[]> {
    const items = ctx.offline
      ? await this.listFromFixtures(ctx.fixturesDir)
      : await this.listFromLivePortal(ctx);

    return typeof ctx.limit === "number" ? items.slice(0, ctx.limit) : items;
  }

  protected async listFromFixtures(fixturesDir: string): Promise<DiscoveredCircular[]> {
    const regulatorDir = path.join(fixturesDir, this.regulator.toLowerCase());
    const indexPath = path.join(regulatorDir, "index.json");
    try {
      const raw = await readFile(indexPath, "utf-8");
      const items = JSON.parse(raw) as FixtureIndexItem[];
      return items.map((item) => ({
        regulator: this.regulator,
        circularNumber: item.circular_number,
        title: item.title,
        date: item.date,
        sourceUrl: item.source_url,
        fixturePath: path.join(regulatorDir, item.file),
      }));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  protected async listFromLivePortal(ctx: AdapterContext): Promise<DiscoveredCircular[]> {
    const response = await ctx.rateLimiter.fetch(
      this.listingUrl,
      { headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" } },
      ctx.fetchImpl,
    );
    if (!response.ok) {
      throw new Error(
        `[${this.regulator}] Failed to fetch listing ${this.listingUrl}: HTTP ${response.status}`,
      );
    }
    const html = await response.text();
    return this.parseListingHtml(html);
  }

  async fetchDocument(
    circular: DiscoveredCircular,
    ctx: AdapterContext,
  ): Promise<FetchedDocument> {
    if (ctx.offline || circular.fixturePath) {
      if (!circular.fixturePath) {
        throw new Error(
          `[${this.regulator}] Offline mode requested but no fixturePath set for ${circular.circularNumber}`,
        );
      }
      const bytes = await readFile(circular.fixturePath);
      return {
        bytes: new Uint8Array(bytes),
        filenameHint: path.basename(circular.fixturePath),
      };
    }

    const response = await ctx.rateLimiter.fetch(circular.sourceUrl, {}, ctx.fetchImpl);
    if (!response.ok) {
      throw new Error(
        `[${this.regulator}] Failed to download ${circular.sourceUrl}: HTTP ${response.status}`,
      );
    }
    const arrayBuffer = await response.arrayBuffer();
    const urlPath = new URL(circular.sourceUrl).pathname;
    const filenameHint = path.basename(urlPath) || `${this.regulator.toLowerCase()}.pdf`;
    return {
      bytes: new Uint8Array(arrayBuffer),
      filenameHint,
    };
  }
}

export function extractPdfLinks(html: string, baseUrl: string): Array<{ url: string; label: string }> {
  const results: Array<{ url: string; label: string }> = [];
  const anchorRegex = /<a\s+[^>]*href=["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const href = match[1]?.trim();
    const label = (match[2] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!href) continue;
    try {
      const resolved = new URL(href, baseUrl).toString();
      results.push({ url: resolved, label: label || path.basename(href) });
    } catch {
      // Skip malformed URLs
    }
  }
  return results;
}

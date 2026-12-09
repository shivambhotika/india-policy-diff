import {
  BaseRegulatorAdapter,
  decodeHtmlEntities,
  extractPdfLinks,
  parseHumanDate,
  stripHtmlTags,
} from "./base.js";
import type { AdapterContext, DiscoveredCircular } from "./types.js";

export class CbdtAdapter extends BaseRegulatorAdapter {
  readonly regulator = "CBDT" as const;
  readonly displayName = "Central Board of Direct Taxes";
  readonly listingUrl = "https://incometaxindia.gov.in/Pages/communications/circulars.aspx";

  protected override async listFromLivePortal(ctx: AdapterContext): Promise<DiscoveredCircular[]> {
    const response = await ctx.rateLimiter.fetch(
      this.listingUrl,
      { headers: { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8" } },
      ctx.fetchImpl,
    );
    if (response.status === 403) {
      throw new Error(
        `[CBDT] Portal returned HTTP 403 (Akamai WAF blocks automated fetches on ${this.listingUrl}). ` +
          `Use --offline fixture replay or supply a local circular fixture instead.`,
      );
    }
    if (!response.ok) {
      throw new Error(
        `[CBDT] Failed to fetch listing ${this.listingUrl}: HTTP ${response.status}`,
      );
    }
    const html = await response.text();
    return this.parseListingHtml(html);
  }

  parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    const results: DiscoveredCircular[] = [];
    const seen = new Set<string>();

    // Structured table row parsing when dates sit in adjacent cells
    const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRegex.exec(html)) !== null) {
      const row = rowMatch[1] ?? "";
      const linkMatch = row.match(
        /<a\s+[^>]*href=["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/i,
      );
      if (!linkMatch?.[1]) continue;

      let resolvedUrl: string;
      try {
        resolvedUrl = new URL(decodeHtmlEntities(linkMatch[1].trim()), this.listingUrl).toString();
      } catch {
        continue;
      }
      if (seen.has(resolvedUrl)) continue;
      seen.add(resolvedUrl);

      const title = stripHtmlTags(linkMatch[2] ?? "");
      const rowText = stripHtmlTags(row);
      const date = parseHumanDate(rowText) ?? today;
      const numMatch = rowText.match(/Circular\s+No\.?\s*\d+\/\d{4}/i);

      results.push({
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `CBDT-CIRC-${date}-${results.length + 1}`,
        title: title || numMatch?.[0] || `CBDT Circular (${date})`,
        date,
        sourceUrl: resolvedUrl,
      });
    }

    if (results.length > 0) {
      return results;
    }

    // Fallback: direct PDF links outside tables
    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const date = parseHumanDate(link.label) ?? today;
      const numMatch = link.label.match(/Circular\s+No\.?\s*\d+\/\d{4}/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `CBDT-CIRC-${date}-${index + 1}`,
        title: link.label,
        date,
        sourceUrl: link.url,
      };
    });
  }
}

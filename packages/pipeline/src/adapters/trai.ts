import {
  BaseRegulatorAdapter,
  decodeHtmlEntities,
  extractPdfLinks,
  parseHumanDate,
  stripHtmlTags,
} from "./base.js";
import type { DiscoveredCircular } from "./types.js";

export class TraiAdapter extends BaseRegulatorAdapter {
  readonly regulator = "TRAI" as const;
  readonly displayName = "Telecom Regulatory Authority of India";
  readonly listingUrl = "https://www.trai.gov.in/release-publication/directions";

  parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    const results: DiscoveredCircular[] = [];
    const seen = new Set<string>();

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

      const rowText = stripHtmlTags(row);
      const title = stripHtmlTags(linkMatch[2] ?? "") || rowText.slice(0, 120);
      const date = parseHumanDate(rowText) ?? today;
      const numMatch = rowText.match(/F\.\s*No\.?\s*[A-Z0-9/-]+/i);

      results.push({
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `TRAI-DIR-${date}-${results.length + 1}`,
        title,
        date,
        sourceUrl: resolvedUrl,
      });
    }

    if (results.length > 0) return results;

    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const date = parseHumanDate(link.label) ?? today;
      const numMatch = link.label.match(/F\.\s*No\.?\s*[A-Z0-9/-]+/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `TRAI-DIR-${date}-${index + 1}`,
        title: link.label,
        date,
        sourceUrl: link.url,
      };
    });
  }
}

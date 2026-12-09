import path from "node:path";
import {
  BaseRegulatorAdapter,
  decodeHtmlEntities,
  parseHumanDate,
  parseRssItems,
  stripHtmlTags,
} from "./base.js";
import type { DiscoveredCircular } from "./types.js";

/** Fixes a known SEBI RSS feed quirk where links are prefixed twice with https://www.sebi.gov.in/. */
export function normalizeSebiUrl(rawUrl: string): string {
  const cleaned = decodeHtmlEntities(rawUrl).trim();
  const doubled = cleaned.match(/^https?:\/\/www\.sebi\.gov\.in\/(https?:\/\/.+)$/i);
  return doubled?.[1] ? doubled[1] : cleaned;
}

function extractSebiCircularNumber(text: string, url: string): string | undefined {
  const match = text.match(/SEBI\/HO\/[A-Z0-9/_-]+\/\d+/i);
  if (match?.[0]) return match[0].toUpperCase();

  const idMatch = url.match(/_(\d+)\.html?$/i);
  if (idMatch?.[1]) return `SEBI-CIRC-${idMatch[1]}`;

  return undefined;
}

export class SebiAdapter extends BaseRegulatorAdapter {
  readonly regulator = "SEBI" as const;
  readonly displayName = "Securities and Exchange Board of India";
  readonly listingUrl =
    "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=1&ssid=7&smid=0";

  parseListingHtml(content: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);

    // Support SEBI RSS feed if provided
    if (content.includes("<rss") || content.includes("<item>")) {
      return parseRssItems(content).map((item, index) => {
        const sourceUrl = normalizeSebiUrl(item.link);
        const date = parseHumanDate(item.pubDate) ?? today;
        const circularNumber =
          extractSebiCircularNumber(item.title, sourceUrl) ??
          `SEBI-RSS-${date}-${index + 1}`;
        return {
          regulator: this.regulator,
          circularNumber,
          title: item.title,
          date,
          sourceUrl,
        };
      });
    }

    // Primary path: SEBI Circulars HTML table rows
    // <tr><td>Dec 03, 2026</td><td><a href="https://www.sebi.gov.in/legal/circulars/...">Title</a></td></tr>
    const results: DiscoveredCircular[] = [];
    const seen = new Set<string>();
    const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(content)) !== null) {
      const row = rowMatch[1] ?? "";
      const linkMatch = row.match(
        /<a\s+[^>]*href=["']([^"']*(?:legal\/circulars|\.pdf)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i,
      );
      if (!linkMatch?.[1]) continue;

      let resolvedUrl: string;
      try {
        resolvedUrl = normalizeSebiUrl(
          new URL(decodeHtmlEntities(linkMatch[1].trim()), this.listingUrl).toString(),
        );
      } catch {
        continue;
      }

      if (seen.has(resolvedUrl)) continue;
      seen.add(resolvedUrl);

      const title =
        stripHtmlTags(linkMatch[2] ?? "") || path.basename(new URL(resolvedUrl).pathname);
      const firstCellMatch = row.match(/<td\b[^>]*>([\s\S]*?)<\/td>/i);
      const date =
        parseHumanDate(firstCellMatch?.[1]) ?? parseHumanDate(row) ?? today;
      const circularNumber =
        extractSebiCircularNumber(title, resolvedUrl) ??
        `SEBI-CIRC-${date}-${results.length + 1}`;

      results.push({
        regulator: this.regulator,
        circularNumber,
        title,
        date,
        sourceUrl: resolvedUrl,
      });
    }

    return results;
  }
}

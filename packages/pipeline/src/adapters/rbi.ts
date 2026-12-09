import {
  BaseRegulatorAdapter,
  extractPdfLinks,
  parseHumanDate,
  parseRssItems,
  stripHtmlTags,
} from "./base.js";
import type { DiscoveredCircular } from "./types.js";

function extractRbiCircularNumber(text: string): string | undefined {
  const rbiMatch = text.match(/RBI\/(?:[A-Z0-9-]+\/)?\d{4}-\d{2}\/\d+/i);
  if (rbiMatch?.[0]) return rbiMatch[0].toUpperCase();

  const femaMatch = text.match(/No\.\s*FEMA\.[A-Z0-9()./-]+/i);
  if (femaMatch?.[0]) return femaMatch[0].replace(/\.$/, "").trim();

  return undefined;
}

export class RbiAdapter extends BaseRegulatorAdapter {
  readonly regulator = "RBI" as const;
  readonly displayName = "Reserve Bank of India";
  readonly listingUrl = "https://www.rbi.org.in/notifications_rss.xml";

  parseListingHtml(content: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);

    // Primary path: official RBI Notifications RSS feed
    if (content.includes("<rss") || content.includes("<item>")) {
      return parseRssItems(content).map((item, index) => {
        const plainDesc = item.description ? stripHtmlTags(item.description) : "";
        const date =
          parseHumanDate(item.pubDate) ??
          parseHumanDate(plainDesc.slice(0, 400)) ??
          today;
        const idMatch = item.link.match(/[?&]Id=(\d+)/i);
        const circularNumber =
          extractRbiCircularNumber(`${item.title} ${plainDesc.slice(0, 500)}`) ??
          (idMatch?.[1] ? `RBI-NOTIF-${idMatch[1]}` : `RBI-NOTIF-${date}-${index + 1}`);

        return {
          regulator: this.regulator,
          circularNumber,
          title: item.title,
          date,
          sourceUrl: item.link,
        };
      });
    }

    // Fallback path: direct PDF links in HTML
    return extractPdfLinks(content, "https://www.rbi.org.in/Scripts/NotificationUser.aspx").map(
      (link, index) => {
        const date = parseHumanDate(link.label) ?? today;
        const circularNumber =
          extractRbiCircularNumber(link.label) ?? `RBI-NOTIF-${date}-${index + 1}`;
        return {
          regulator: this.regulator,
          circularNumber,
          title: link.label,
          date,
          sourceUrl: link.url,
        };
      },
    );
  }
}

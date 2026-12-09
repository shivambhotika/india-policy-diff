import { BaseRegulatorAdapter, extractPdfLinks } from "./base.js";
import type { DiscoveredCircular } from "./types.js";

export class RbiAdapter extends BaseRegulatorAdapter {
  readonly regulator = "RBI" as const;
  readonly displayName = "Reserve Bank of India";
  readonly listingUrl = "https://www.rbi.org.in/Scripts/NotificationUser.aspx";

  protected parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const numMatch = link.label.match(/RBI\/\d{4}-\d{2}\/\d+/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `RBI-NOTIF-${today}-${index + 1}`,
        title: link.label,
        date: today,
        sourceUrl: link.url,
      };
    });
  }
}

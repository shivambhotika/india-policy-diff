import { BaseRegulatorAdapter, extractPdfLinks } from "./base.js";
import type { DiscoveredCircular } from "./types.js";

export class SebiAdapter extends BaseRegulatorAdapter {
  readonly regulator = "SEBI" as const;
  readonly displayName = "Securities and Exchange Board of India";
  readonly listingUrl = "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?doListing=yes&sid=1&ssid=7&smid=0";

  protected parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const numMatch = link.label.match(/SEBI\/HO\/[A-Z0-9/_-]+\/\d+/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `SEBI-CIRC-${today}-${index + 1}`,
        title: link.label,
        date: today,
        sourceUrl: link.url,
      };
    });
  }
}

import { BaseRegulatorAdapter, extractPdfLinks } from "./base.js";
import type { DiscoveredCircular } from "./types.js";

export class CbdtAdapter extends BaseRegulatorAdapter {
  readonly regulator = "CBDT" as const;
  readonly displayName = "Central Board of Direct Taxes";
  readonly listingUrl = "https://incometaxindia.gov.in/Pages/communications/circulars.aspx";

  protected parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const numMatch = link.label.match(/Circular\s+No\.?\s*\d+\/\d{4}/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `CBDT-CIRC-${today}-${index + 1}`,
        title: link.label,
        date: today,
        sourceUrl: link.url,
      };
    });
  }
}

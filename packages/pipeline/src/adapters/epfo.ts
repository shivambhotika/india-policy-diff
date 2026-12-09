import { BaseRegulatorAdapter, extractPdfLinks } from "./base.js";
import type { DiscoveredCircular } from "./types.js";

export class EpfoAdapter extends BaseRegulatorAdapter {
  readonly regulator = "EPFO" as const;
  readonly displayName = "Employees' Provident Fund Organisation";
  readonly listingUrl = "https://www.epfindia.gov.in/site_en/circulars.php";

  protected parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    return extractPdfLinks(html, this.listingUrl).map((link, index) => {
      const numMatch = link.label.match(/[A-Z0-9-]+\/\d{4}-\d{2}\/\d+/i);
      return {
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `EPFO-CIRC-${today}-${index + 1}`,
        title: link.label,
        date: today,
        sourceUrl: link.url,
      };
    });
  }
}

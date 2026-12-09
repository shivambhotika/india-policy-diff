import path from "node:path";
import {
  BaseRegulatorAdapter,
  extractPdfLinks,
  parseHumanDate,
} from "./base.js";
import type { DiscoveredCircular } from "./types.js";

const IGNORED_EPFO_FILES = /(citizencharter|rti|tender|recruitment|transferpolicy)/i;

function inferDateFromEpfoUrl(url: string): string | undefined {
  const filename = path.basename(new URL(url).pathname);
  const fromFilename = parseHumanDate(filename);
  if (fromFilename) return fromFilename;

  // WordPress upload path: /wp-content/uploads/2026/12/...
  const wpMonth = url.match(/\/uploads\/(20\d{2})\/(\d{2})\//);
  if (wpMonth?.[1] && wpMonth?.[2]) {
    return `${wpMonth[1]}-${wpMonth[2]}-01`;
  }
  return undefined;
}

function cleanFilenameTitle(url: string): string {
  const base = decodeURIComponent(path.basename(new URL(url).pathname, ".pdf"));
  return base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

export class EpfoAdapter extends BaseRegulatorAdapter {
  readonly regulator = "EPFO" as const;
  readonly displayName = "Employees' Provident Fund Organisation";
  readonly listingUrl = "https://www.epfindia.gov.in/circulars/";

  parseListingHtml(html: string): DiscoveredCircular[] {
    const today = new Date().toISOString().slice(0, 10);
    const seen = new Set<string>();
    const results: DiscoveredCircular[] = [];

    for (const link of extractPdfLinks(html, this.listingUrl)) {
      if (seen.has(link.url) || IGNORED_EPFO_FILES.test(link.url)) {
        continue;
      }
      seen.add(link.url);

      const date =
        parseHumanDate(link.label) ?? inferDateFromEpfoUrl(link.url) ?? today;
      const numMatch = link.label.match(/[A-Z0-9-]+(?:\/[A-Z0-9-]+)*\/\d{4}(?:-\d{2})?\/\d+/i);
      const baseSlug = path
        .basename(new URL(link.url).pathname, ".pdf")
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .slice(0, 48);
      const title =
        link.label && !/^(download|view|view pdf|pdf|click here)$/i.test(link.label)
          ? link.label
          : cleanFilenameTitle(link.url);

      results.push({
        regulator: this.regulator,
        circularNumber: numMatch?.[0] ?? `EPFO-${baseSlug || `${date}-${results.length + 1}`}`,
        title,
        date,
        sourceUrl: link.url,
      });
    }

    return results;
  }
}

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

export interface RssItem {
  title: string;
  link: string;
  pubDate?: string;
  description?: string;
}

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number.parseInt(code, 10)))
    .replace(/\u200B/g, "");
}

export function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(
    input
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|tr|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function pad2(n: number | string): string {
  return String(n).padStart(2, "0");
}

function isValidIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso);
}

/**
 * Parses common Indian regulatory portal date formats into YYYY-MM-DD:
 * - ISO: 2026-12-03
 * - Month DD, YYYY: Dec 03, 2026 / December 04, 2026
 * - DD Month YYYY / RFC2822: Tue, 08 Dec 2026 09:15:00 / 09 Dec, 2026 +0530
 * - DD-MM-YYYY / DD/MM/YYYY / DD.MM.YYYY
 * - Compact DDMMYYYY (common in EPFO filenames like NPSCircular_02122026.pdf)
 */
export function parseHumanDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;

  // 1. ISO YYYY-MM-DD
  const isoMatch = cleaned.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  // 2. DD Month[,] YYYY (including RFC-2822 pubDate)
  const dmyWord = cleaned.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9}),?\s+(\d{4})\b/i,
  );
  if (dmyWord) {
    const month = MONTHS[dmyWord[2]!.toLowerCase()];
    if (month) {
      const candidate = `${dmyWord[3]}-${month}-${pad2(dmyWord[1]!)}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }

  // 3. Month DD[,] YYYY (e.g. "Dec 03, 2026" on SEBI)
  const mdyWord = cleaned.match(
    /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  if (mdyWord) {
    const month = MONTHS[mdyWord[1]!.toLowerCase()];
    if (month) {
      const candidate = `${mdyWord[3]}-${month}-${pad2(mdyWord[2]!)}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }

  // 4. DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY
  const dmyNum = cleaned.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (dmyNum) {
    const candidate = `${dmyNum[3]}-${pad2(dmyNum[2]!)}-${pad2(dmyNum[1]!)}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  // 5. Compact DDMMYYYY (e.g. _02122026)
  const compact = cleaned.match(/(?:^|[^0-9])(\d{2})(\d{2})(20\d{2})(?:[^0-9]|$)/);
  if (compact) {
    const candidate = `${compact[3]}-${compact[2]}-${compact[1]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  return undefined;
}

function unwrapCdata(value: string): string {
  const cdata = value.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return (cdata ? cdata[1]! : value).trim();
}

export function parseRssItems(xml: string): RssItem[] {
  const items: RssItem[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1] ?? "";
    const getTag = (tag: string): string | undefined => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
      return m?.[1] ? unwrapCdata(m[1]) : undefined;
    };

    const title = decodeHtmlEntities(getTag("title") ?? "").replace(/\s+/g, " ").trim();
    const link = decodeHtmlEntities(getTag("link") ?? "").trim();
    const pubDate = getTag("pubDate");
    const description = getTag("description");

    if (title && link) {
      items.push({ title, link, pubDate, description });
    }
  }

  return items;
}

/**
 * Resolves embedded PDF URLs from regulator detail pages, including:
 * - SEBI iframe viewer pattern: `?file=https://www.sebi.gov.in/...pdf`
 * - Direct `<a href="...pdf">` or `<iframe src="...pdf">`
 */
export function resolveEmbeddedPdfUrl(html: string, baseUrl: string): string | undefined {
  const fileParamMatch = html.match(/[?&]file=(https?:\/\/[^"'&\s>]+\.pdf(?:\?[^"'\s>]*)?)/i);
  if (fileParamMatch?.[1]) {
    return decodeHtmlEntities(fileParamMatch[1]);
  }

  const directMatch = html.match(
    /(?:href|src)=["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
  );
  if (directMatch?.[1]) {
    try {
      return new URL(decodeHtmlEntities(directMatch[1]), baseUrl).toString();
    } catch {
      return undefined;
    }
  }

  return undefined;
}

export function extractPdfLinks(html: string, baseUrl: string): Array<{ url: string; label: string }> {
  const results: Array<{ url: string; label: string }> = [];
  const anchorRegex = /<a\s+[^>]*href=["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const href = match[1]?.trim();
    const label = stripHtmlTags(match[2] ?? "");
    if (!href) continue;
    try {
      const resolved = new URL(decodeHtmlEntities(href), baseUrl).toString();
      results.push({ url: resolved, label: label || path.basename(href) });
    } catch {
      // Skip malformed URLs
    }
  }
  return results;
}

export abstract class BaseRegulatorAdapter implements RegulatorAdapter {
  abstract readonly regulator: Regulator;
  abstract readonly displayName: string;
  abstract readonly listingUrl: string;

  /** Parse live listing HTML/XML from the regulator portal into DiscoveredCircular items. */
  abstract parseListingHtml(html: string): DiscoveredCircular[];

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
      { headers: { accept: "application/rss+xml,application/xml,text/html;q=0.9,*/*;q=0.8" } },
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

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/html")) {
      const html = await response.text();
      const embeddedPdf = resolveEmbeddedPdfUrl(html, circular.sourceUrl);
      if (embeddedPdf) {
        const pdfResponse = await ctx.rateLimiter.fetch(embeddedPdf, {}, ctx.fetchImpl);
        if (pdfResponse.ok) {
          const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
          const pdfPath = new URL(embeddedPdf).pathname;
          return {
            bytes: pdfBytes,
            filenameHint: path.basename(pdfPath) || `${this.regulator.toLowerCase()}.pdf`,
          };
        }
      }
      // Fall back to clean plain text extracted from the HTML notification page
      const plainText = stripHtmlTags(html);
      return {
        bytes: new TextEncoder().encode(plainText),
        filenameHint: `${this.regulator.toLowerCase()}-circular.txt`,
      };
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

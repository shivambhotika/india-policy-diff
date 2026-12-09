import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CbdtAdapter,
  EpfoAdapter,
  normalizeSebiUrl,
  parseHumanDate,
  RbiAdapter,
  resolveEmbeddedPdfUrl,
  SebiAdapter,
} from "./adapters/index.js";
import { PoliteRateLimiter } from "./rate-limiter.js";
import { runSync } from "./sync.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const FIXTURES_DIR = path.join(REPO_ROOT, "fixtures");

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("Portal HTML/RSS Parsers & Dry-Run Mode", () => {
  it("parses Indian regulatory portal date formats into YYYY-MM-DD", () => {
    expect(parseHumanDate("Tue, 08 Dec 2026 09:15:00")).toBe("2026-12-08");
    expect(parseHumanDate("09 Dec, 2026 +0530")).toBe("2026-12-09");
    expect(parseHumanDate("Dec 03, 2026")).toBe("2026-12-03");
    expect(parseHumanDate("04th December, 2026")).toBe("2026-12-04");
    expect(parseHumanDate("15/04/2025")).toBe("2025-04-15");
    expect(parseHumanDate("NPSCircular_02122026.pdf")).toBe("2026-12-02");
  });

  it("parses live RBI notifications RSS XML with real circular numbers and pubDates", () => {
    const rbiRssSample = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Reserve Bank of India (Non-resident Investment in Debt Instruments) Directions, 2026]]></title>
          <description><![CDATA[<p>RBI/FMRD/2026-27/481<br>December 04, 2026</p>]]></description>
          <link>https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13779&amp;Mode=0</link>
          <pubDate>Fri, 04 Dec 2026 17:40:00</pubDate>
        </item>
        <item>
          <title><![CDATA[Foreign Exchange Management (Debt Instruments) (Fifth Amendment) Regulations, 2026]]></title>
          <description><![CDATA[<p>No. FEMA.396(5)/2026-RB. &mdash; In exercise of powers</p>]]></description>
          <link>https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13780&amp;Mode=0</link>
          <pubDate>Tue, 08 Dec 2026 09:15:00</pubDate>
        </item>
      </channel></rss>`;

    const adapter = new RbiAdapter();
    const items = adapter.parseListingHtml(rbiRssSample);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      regulator: "RBI",
      circularNumber: "RBI/FMRD/2026-27/481",
      date: "2026-12-04",
      sourceUrl: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13779&Mode=0",
    });
    expect(items[1]).toMatchObject({
      regulator: "RBI",
      circularNumber: "No. FEMA.396(5)/2026-RB",
      date: "2026-12-08",
    });
  });

  it("parses live SEBI circulars HTML table, fixes doubled RSS URLs, and resolves iframe PDF links", () => {
    const sebiTableHtml = `
      <table><tbody>
        <tr>
          <td>Dec 03, 2026</td>
          <td><a href="https://www.sebi.gov.in/legal/circulars/dec-2026/review-of-framework-reits-_84390.html" class="points">Review of Framework related to exit offer for REITs&#8203;</a></td>
        </tr>
      </tbody></table>`;

    const adapter = new SebiAdapter();
    const items = adapter.parseListingHtml(sebiTableHtml);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      regulator: "SEBI",
      circularNumber: "SEBI-CIRC-84390",
      date: "2026-12-03",
      sourceUrl:
        "https://www.sebi.gov.in/legal/circulars/dec-2026/review-of-framework-reits-_84390.html",
    });

    // SEBI RSS duplicated host bug
    expect(
      normalizeSebiUrl(
        "https://www.sebi.gov.in/https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/test_p.pdf",
      ),
    ).toBe("https://www.sebi.gov.in/sebi_data/commondocs/dec-2026/test_p.pdf");

    // SEBI detail page iframe PDF extraction
    const detailHtml = `<iframe src="../../../web/?file=https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/1796296649988.pdf"></iframe>`;
    expect(
      resolveEmbeddedPdfUrl(
        detailHtml,
        "https://www.sebi.gov.in/legal/circulars/dec-2026/review-of-framework-reits-_84390.html",
      ),
    ).toBe("https://www.sebi.gov.in/sebi_data/attachdocs/dec-2026/1796296649988.pdf");
  });

  it("parses EPFO WordPress CDN PDF links, filters non-circular chrome, and infers dates", () => {
    const epfoHtml = `
      <a href="https://pmvbry-cdn.epfindia.gov.in/wp-content/uploads/2025/11/CitizenCharter.pdf">Citizen Charter</a>
      <a href="https://pmvbry-cdn.epfindia.gov.in/wp-content/uploads/2026/12/NPSCircular_02122026.pdf">Download</a>
      <a href="https://pmvbry-cdn.epfindia.gov.in/wp-content/uploads/2026/12/PQ_07122026.pdf">EPFO/WSU/2026/71 Clarification on Pension</a>`;

    const adapter = new EpfoAdapter();
    const items = adapter.parseListingHtml(epfoHtml);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      regulator: "EPFO",
      date: "2026-12-02",
      title: "NPSCircular 02122026",
    });
    expect(items[1]).toMatchObject({
      regulator: "EPFO",
      circularNumber: "EPFO/WSU/2026/71",
      date: "2026-12-07",
    });
  });

  it("parses CBDT table HTML and reports clear Akamai 403 diagnostic on live block", async () => {
    const cbdtHtml = `
      <table>
        <tr>
          <td>Circular No. 05/2026</td>
          <td>18/02/2026</td>
          <td><a href="/communications/circular/circular-05-2026.pdf">Exemption Guidelines under Section 10</a></td>
        </tr>
      </table>`;

    const adapter = new CbdtAdapter();
    const items = adapter.parseListingHtml(cbdtHtml);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      regulator: "CBDT",
      circularNumber: "Circular No. 05/2026",
      date: "2026-02-18",
      sourceUrl: "https://incometaxindia.gov.in/communications/circular/circular-05-2026.pdf",
    });

    const mockFetch403 = vi.fn(async () => new Response("Access Denied", { status: 403 }));
    await expect(
      adapter.listCirculars({
        offline: false,
        fixturesDir: FIXTURES_DIR,
        rateLimiter: new PoliteRateLimiter({ minDelayMs: 0, maxRetries: 0 }),
        fetchImpl: mockFetch403 as typeof globalThis.fetch,
      }),
    ).rejects.toThrow(/Akamai WAF/i);
  });

  it("runs --dry-run without invoking the LLM or writing any files to data/", async () => {
    const tempDataDir = await mkdtemp(path.join(os.tmpdir(), "ipd-dryrun-data-"));
    const tempWorkDir = await mkdtemp(path.join(os.tmpdir(), "ipd-dryrun-work-"));
    tempDirs.push(tempDataDir, tempWorkDir);

    const mockProvider = {
      name: "mock-llm",
      extract: vi.fn(),
    };

    const report = await runSync({
      dataDir: tempDataDir,
      fixturesDir: FIXTURES_DIR,
      offline: true,
      dryRun: true,
      provider: mockProvider,
      tmpBaseDir: tempWorkDir,
    });

    expect(report.dryRun).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.processed).toBe(0);
    expect(report.dryRunItems).toHaveLength(27);
    expect(report.dryRunItems.every((item) => item.status === "would_process")).toBe(true);
    expect(mockProvider.extract).not.toHaveBeenCalled();

    // Verify nothing was written to data/ and no /tmp dirs leaked
    expect(await readdir(tempDataDir)).toEqual([]);
    expect(await readdir(tempWorkDir)).toEqual([]);
  });
});

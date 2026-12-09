import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { buildStaticSite } from "./build-site.js";
import { ingestSingleCircular } from "./ingest-url.js";
import { loadManifest } from "./manifest.js";
import {
  assessOcrQuality,
  filterBilingualDuplicateSections,
  processDocumentInTemp,
} from "./pdf.js";
import { GeminiProvider } from "./providers/gemini.js";
import { OfflineExtractorProvider } from "./providers/offline.js";
import { OllamaProvider } from "./providers/ollama.js";
import { PoliteRateLimiter } from "./rate-limiter.js";
import { runSync } from "./sync.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const FIXTURES_DIR = path.join(REPO_ROOT, "fixtures");

const createdTempDirs: string[] = [];

afterEach(async () => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("@india-policy-diff/pipeline", () => {
  it("processes documents in an ephemeral temp directory and cleans up afterwards", async () => {
    const isolatedTmp = await mkdtemp(path.join(os.tmpdir(), "ipd-test-tmp-"));
    createdTempDirs.push(isolatedTmp);

    const sampleText =
      "Circular Number: RBI/2025-26/99\n" +
      "This circular introduces updated reporting norms for Scheduled Commercial Banks " +
      "and Non-Banking Financial Companies with detailed compliance instructions for Q2 FY26. ".repeat(4);

    const result = await processDocumentInTemp(
      new TextEncoder().encode(sampleText),
      "sample.txt",
      isolatedTmp,
    );

    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.ocrConfidence).toBe("high");
    expect(result.tempDirCleaned).toBe(true);

    // Verify no leftover temp folders remain inside isolatedTmp
    const remaining = await readdir(isolatedTmp);
    expect(remaining).toEqual([]);
  });

  it("replays offline fixtures for all 8 regulators and deduplicates by source_url & sha256", async () => {
    const tempDataDir = await mkdtemp(path.join(os.tmpdir(), "ipd-test-data-"));
    const isolatedTmp = await mkdtemp(path.join(os.tmpdir(), "ipd-test-work-"));
    createdTempDirs.push(tempDataDir, isolatedTmp);

    const firstRun = await runSync({
      dataDir: tempDataDir,
      fixturesDir: FIXTURES_DIR,
      offline: true,
      tmpBaseDir: isolatedTmp,
    });

    expect(firstRun.errors).toEqual([]);
    expect(firstRun.processed).toBe(13);
    expect(firstRun.skippedDuplicates).toBe(0);

    const manifest = await loadManifest(path.join(tempDataDir, "manifest.json"));
    expect(manifest.entries).toHaveLength(13);
    expect(new Set(manifest.entries.map((e) => e.regulator))).toEqual(
      new Set(["RBI", "EPFO", "CBDT", "SEBI", "IRDAI", "MCA", "CBIC", "TRAI"]),
    );

    // Second run must skip every circular via fast source_url / sha256 dedup
    const secondRun = await runSync({
      dataDir: tempDataDir,
      fixturesDir: FIXTURES_DIR,
      offline: true,
      tmpBaseDir: isolatedTmp,
    });

    expect(secondRun.errors).toEqual([]);
    expect(secondRun.processed).toBe(0);
    expect(secondRun.skippedDuplicates).toBe(13);

    // Ensure no temp artifacts leaked
    expect(await readdir(isolatedTmp)).toEqual([]);
  });

  it("calls Ollama with configured baseUrl/model and validates JSON output with Zod", async () => {
    const mockFetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          response: JSON.stringify({
            title: "Updated KYC Norms for Digital Lending",
            circular_number: "RBI/2025-26/77",
            date: "2025-05-10",
            effective_date: "2025-06-01",
            what_changed: "Mandated video-KYC re-verification for high-risk digital lending accounts.",
            superseded_circulars: ["RBI/2023-24/12"],
            affected_entities: ["Scheduled Commercial Banks", "NBFCs"],
            changes: [
              {
                clause: "Clause 4.1",
                previous_rule: "Periodic KYC refresh every 5 years.",
                new_rule: "Annual video-KYC refresh for high-risk accounts.",
                impact: "Tighter onboarding and ongoing due diligence.",
              },
            ],
          }),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = new OllamaProvider({
      baseUrl: "http://localhost:11434",
      model: "llama3.2:3b",
      fetchImpl: mockFetch as typeof globalThis.fetch,
    });

    const diff = await provider.extract({
      regulator: "RBI",
      sourceUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=99999",
      sha256: "b".repeat(64),
      ocrConfidence: "high",
      rawText: "Sample circular text for digital lending KYC norms.",
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockFetch.mock.calls[0]!;
    expect(calledUrl).toBe("http://localhost:11434/api/generate");
    const body = JSON.parse(String(calledInit?.body));
    expect(body.model).toBe("llama3.2:3b");
    expect(body.format).toBe("json");
    expect(diff.id).toBe("rbi-2025-05-10-rbi-2025-26-77");
    expect(diff.extractor).toBe("ollama:llama3.2:3b");
  });

  it("enforces polite User-Agent header in PoliteRateLimiter", async () => {
    const limiter = new PoliteRateLimiter({ minDelayMs: 0, maxRetries: 0 });
    const mockFetch = vi.fn(async () => new Response("ok", { status: 200 }));

    await limiter.fetch("https://example.org/test", {}, mockFetch as typeof globalThis.fetch);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const headers = new Headers(mockFetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("user-agent")).toContain("india-policy-diff");
  });

  it("retries once with a Zod repair prompt when Ollama returns incomplete JSON", async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: JSON.stringify({
              title: "Incomplete Circular",
              what_changed: "short",
            }),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: JSON.stringify({
              title: "Repaired Circular on UPI Limits",
              circular_number: "RBI/2025-26/88",
              date: "2025-07-01",
              effective_date: "2025-07-15",
              what_changed: "Raised per-transaction UPI limit for tax payments to INR 5 lakh.",
              superseded_circulars: [],
              affected_entities: ["Payment System Providers", "Scheduled Commercial Banks"],
              changes: [
                {
                  clause: "Section 2",
                  previous_rule: "Per-transaction cap was INR 1 lakh.",
                  new_rule: "Per-transaction cap raised to INR 5 lakh for verified tax payments.",
                  impact: "Enables higher-value direct tax payments via UPI.",
                },
              ],
            }),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const provider = new OllamaProvider({
      model: "qwen3.5:2b",
      maxRepairRetries: 1,
      fetchImpl: mockFetch as typeof globalThis.fetch,
    });

    const diff = await provider.extract({
      regulator: "RBI",
      circularNumberHint: "RBI/2025-26/88",
      dateHint: "2025-07-01",
      sourceUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=88888",
      sha256: "c".repeat(64),
      ocrConfidence: "high",
      rawText: "Sample UPI tax payment circular text.",
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const repairBody = JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body));
    expect(repairBody.prompt).toContain("failed strict schema validation");
    expect(diff.circular_number).toBe("RBI/2025-26/88");
  });

  it("detects scanned image-only PDFs and garbled CID glyph text as low OCR confidence", () => {
    const scanned = assessOcrQuality("Page 1", { isPdf: true, byteLength: 450_000 });
    expect(scanned.confidence).toBe("low");
    expect(scanned.warnings.some((w) => w.startsWith("likely_scanned_pdf"))).toBe(true);

    const garbled = assessOcrQuality(
      "Circular (cid:12) (cid:45) (cid:98) (cid:101) " + "readable text ".repeat(30),
      { isPdf: true, byteLength: 10_000 },
    );
    expect(garbled.confidence).toBe("low");
    expect(garbled.warnings.some((w) => w.startsWith("garbled_cid_glyphs"))).toBe(true);
  });

  it("allows concurrent requests to different hosts in per-host PoliteRateLimiter", async () => {
    const limiter = new PoliteRateLimiter({ minDelayMs: 60, maxRetries: 0 });
    const mockFetch = vi.fn(async () => new Response("ok", { status: 200 }));

    const started = Date.now();
    await Promise.all([
      limiter.fetch("https://rbi.org.in/a", {}, mockFetch as typeof globalThis.fetch),
      limiter.fetch("https://sebi.gov.in/b", {}, mockFetch as typeof globalThis.fetch),
      limiter.fetch("https://epfindia.gov.in/c", {}, mockFetch as typeof globalThis.fetch),
    ]);
    const elapsed = Date.now() - started;

    expect(mockFetch).toHaveBeenCalledTimes(3);
    // Different hosts should run concurrently rather than paying 2 * 60ms serial wait
    expect(elapsed).toBeLessThan(110);
  });

  it("safely filters duplicate Hindi blocks in bilingual docs without touching Hindi-only docs", () => {
    const hindiBlock =
      "भारतीय रिज़र्व बैंक द्वारा जारी यह परिपत्र सभी अनुसूचित वाणिज्यिक बैंकों और गैर-बैंकिंग वित्तीय कंपनियों पर लागू होता है। ".repeat(
        3,
      );
    const englishBlock =
      "Reserve Bank of India circular applicable to all Scheduled Commercial Banks and Non-Banking Financial Companies regarding capital adequacy risk weights and quarterly reporting requirements. ".repeat(
        4,
      );

    const bilingual = filterBilingualDuplicateSections(`${hindiBlock}\n\n${englishBlock}`);
    expect(bilingual.bilingualFiltered).toBe(true);
    expect(bilingual.text).toContain("Reserve Bank of India");
    expect(bilingual.text).not.toContain("भारतीय रिज़र्व बैंक");

    // Hindi-only document must NEVER be stripped
    const hindiOnly = filterBilingualDuplicateSections(hindiBlock);
    expect(hindiOnly.bilingualFiltered).toBe(false);
    expect(hindiOnly.text).toContain("भारतीय रिज़र्व बैंक");
  });

  it("ingests a single circular via ingestSingleCircular and builds static JSON API + RSS feed", async () => {
    const tempDataDir = await mkdtemp(path.join(os.tmpdir(), "ipd-ingest-data-"));
    const tempSiteDir = await mkdtemp(path.join(os.tmpdir(), "ipd-site-out-"));
    createdTempDirs.push(tempDataDir, tempSiteDir);

    const fixtureFile = path.join(FIXTURES_DIR, "cbdt/cbdt-03-2025.txt");
    const first = await ingestSingleCircular({
      regulator: "CBDT",
      sourceUrl: "https://incometaxindia.gov.in/communications/circular/circular-03-2025.pdf",
      localFilePath: fixtureFile,
      dataDir: tempDataDir,
      provider: new OfflineExtractorProvider(),
    });
    expect(first.status).toBe("written");
    expect(first.diff?.regulator).toBe("CBDT");

    const dup = await ingestSingleCircular({
      regulator: "CBDT",
      sourceUrl: "https://incometaxindia.gov.in/communications/circular/circular-03-2025.pdf",
      localFilePath: fixtureFile,
      dataDir: tempDataDir,
      provider: new OfflineExtractorProvider(),
    });
    expect(dup.status).toBe("duplicate");

    const site = await buildStaticSite(tempDataDir, tempSiteDir);
    expect(site.totalDiffs).toBe(1);
    const feedXml = await readFile(path.join(tempSiteDir, "feed.xml"), "utf-8");
    expect(feedXml).toContain('<rss version="2.0">');
    expect(feedXml).toContain("CBDT");
    const sectorFeed = await readFile(path.join(tempSiteDir, "feeds/gst-tax.xml"), "utf-8");
    expect(sectorFeed).toContain("CBDT");
    const llmsTxt = await readFile(path.join(tempSiteDir, "llms.txt"), "utf-8");
    expect(llmsTxt).toContain("# india-policy-diff");
    expect(llmsTxt).toContain("CBDT Circular No. 03/2025");
    const llmsFull = await readFile(path.join(tempSiteDir, "llms-full.txt"), "utf-8");
    expect(llmsFull).toContain("STATUS: ACTIVE");
    const explorerHtml = await readFile(path.join(tempSiteDir, "index.html"), "utf-8");
    expect(explorerHtml).toContain("Copy for WhatsApp / Client Email");
    expect(explorerHtml).toContain("Print / Save PDF");
    expect(explorerHtml).toContain("Income Tax (CBDT)");
    const latestJson = JSON.parse(
      await readFile(path.join(tempSiteDir, "api/v1/latest.json"), "utf-8"),
    );
    expect(latestJson.count).toBe(1);
  });

  it("extracts structured RuleDiff via zero-disk GeminiProvider with Zod validation", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: "Foreign Exchange Management (Debt Instruments) Fifth Amendment",
                      circular_number: "No. FEMA.396(5)/2026-RB",
                      date: "2026-12-08",
                      effective_date: "2026-12-08",
                      what_changed:
                        "Amended FEMA Debt Instruments Regulations to streamline non-resident investment limits.",
                      superseded_circulars: [],
                      affected_entities: ["Authorised Dealer Banks", "Foreign Portfolio Investors"],
                      domains: ["fema/debt", "markets/fpi"],
                      changes: [
                        {
                          clause: "Regulation 3",
                          previous_rule: "Prior sub-limit restrictions applied to debt instruments.",
                          new_rule: "Revised debt instrument investment eligibility under Fifth Amendment.",
                          impact: "Simplifies foreign investor participation in Indian debt markets.",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = new GeminiProvider({
      apiKey: "test-key",
      model: "gemini-2.5-flash",
      fetchImpl: mockFetch as typeof globalThis.fetch,
    });

    const diff = await provider.extract({
      regulator: "RBI",
      sourceUrl: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13780&Mode=0",
      sha256: "e".repeat(64),
      ocrConfidence: "high",
      rawText: "Sample FEMA debt instruments notification text.",
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain("models/gemini-2.5-flash:generateContent");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-goog-api-key")).toBe("test-key");
    expect(diff.extractor).toBe("gemini:gemini-2.5-flash");
    expect(diff.domains).toEqual(["fema/debt", "markets/fpi"]);
  });
});

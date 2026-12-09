import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadManifest } from "./manifest.js";
import { processDocumentInTemp } from "./pdf.js";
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

  it("replays offline fixtures for RBI, EPFO, CBDT, and SEBI and deduplicates by sha256", async () => {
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
    expect(firstRun.processed).toBe(5);
    expect(firstRun.skippedDuplicates).toBe(0);

    const manifest = await loadManifest(path.join(tempDataDir, "manifest.json"));
    expect(manifest.entries).toHaveLength(5);
    expect(new Set(manifest.entries.map((e) => e.regulator))).toEqual(
      new Set(["RBI", "EPFO", "CBDT", "SEBI"]),
    );

    // Second run must skip every circular because sha256 matches data/manifest.json
    const secondRun = await runSync({
      dataDir: tempDataDir,
      fixturesDir: FIXTURES_DIR,
      offline: true,
      tmpBaseDir: isolatedTmp,
    });

    expect(secondRun.errors).toEqual([]);
    expect(secondRun.processed).toBe(0);
    expect(secondRun.skippedDuplicates).toBe(5);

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
});

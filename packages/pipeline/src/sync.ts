import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  REGULATORS,
  renderRuleDiffMarkdown,
  type Regulator,
} from "@india-policy-diff/schema";
import { createDefaultAdapters, type RegulatorAdapter } from "./adapters/index.js";
import { hasSha256, hasSourceUrl, loadManifest, saveManifest, upsertManifestEntry } from "./manifest.js";
import { processDocumentInTemp } from "./pdf.js";
import {
  OfflineExtractorProvider,
  OllamaProvider,
  type ExtractionProvider,
} from "./providers/index.js";
import { PoliteRateLimiter } from "./rate-limiter.js";

export interface SyncOptions {
  dataDir: string;
  fixturesDir: string;
  regulators?: Regulator[];
  offline?: boolean;
  /** Discover circulars, hash in /tmp, and check deduplication without calling the LLM or writing to data/. */
  dryRun?: boolean;
  /** Re-download even if source_url is already present in manifest.json (still dedupes by sha256). */
  force?: boolean;
  provider?: ExtractionProvider;
  adapters?: Partial<Record<Regulator, RegulatorAdapter>>;
  rateLimiter?: PoliteRateLimiter;
  limitPerRegulator?: number;
  tmpBaseDir?: string;
}

export interface DryRunItem {
  regulator: Regulator;
  circularNumber: string;
  title: string;
  date: string;
  sourceUrl: string;
  sha256: string;
  ocrConfidence: "high" | "medium" | "low";
  ocrWarnings: string[];
  byteLength: number;
  status: "would_process" | "duplicate";
}

export interface SyncError {
  regulator: Regulator;
  circularNumber?: string;
  sourceUrl?: string;
  message: string;
}

export interface SyncReport {
  dryRun: boolean;
  processed: number;
  skippedDuplicates: number;
  writtenIds: string[];
  lowConfidenceIds: string[];
  dryRunItems: DryRunItem[];
  errors: SyncError[];
}

export async function runSync(options: SyncOptions): Promise<SyncReport> {
  const manifestPath = path.join(options.dataDir, "manifest.json");
  let manifest = await loadManifest(manifestPath);

  const defaultAdapters = createDefaultAdapters();
  const regulators = options.regulators ?? [...REGULATORS];
  const offline = options.offline ?? false;
  const dryRun = options.dryRun ?? false;
  const provider =
    options.provider ?? (offline ? new OfflineExtractorProvider() : new OllamaProvider());
  const rateLimiter = options.rateLimiter ?? new PoliteRateLimiter({ minDelayMs: offline ? 0 : 1500 });
  const tmpBaseDir = options.tmpBaseDir ?? os.tmpdir();

  const report: SyncReport = {
    dryRun,
    processed: 0,
    skippedDuplicates: 0,
    writtenIds: [],
    lowConfidenceIds: [],
    dryRunItems: [],
    errors: [],
  };

  for (const regulator of regulators) {
    const adapter = options.adapters?.[regulator] ?? defaultAdapters[regulator];
    if (!adapter) continue;

    let circulars;
    try {
      circulars = await adapter.listCirculars({
        offline,
        fixturesDir: options.fixturesDir,
        rateLimiter,
        limit: options.limitPerRegulator,
      });
    } catch (error) {
      report.errors.push({
        regulator,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    for (const circular of circulars) {
      try {
        // Fast pre-download dedup by source_url to avoid unnecessary network & PDF CPU work
        if (!options.force && !dryRun && hasSourceUrl(manifest, circular.sourceUrl)) {
          report.skippedDuplicates += 1;
          continue;
        }

        const fetched = await adapter.fetchDocument(circular, {
          offline,
          fixturesDir: options.fixturesDir,
          rateLimiter,
        });

        const processedDoc = await processDocumentInTemp(
          fetched.bytes,
          fetched.filenameHint,
          tmpBaseDir,
        );

        const isDuplicate = hasSha256(manifest, processedDoc.sha256);
        if (dryRun) {
          report.dryRunItems.push({
            regulator,
            circularNumber: circular.circularNumber,
            title: circular.title,
            date: circular.date,
            sourceUrl: circular.sourceUrl,
            sha256: processedDoc.sha256,
            ocrConfidence: processedDoc.ocrConfidence,
            ocrWarnings: processedDoc.ocrWarnings,
            byteLength: processedDoc.byteLength,
            status: isDuplicate ? "duplicate" : "would_process",
          });
          if (isDuplicate) {
            report.skippedDuplicates += 1;
          }
          continue;
        }

        if (isDuplicate) {
          report.skippedDuplicates += 1;
          continue;
        }

        const diff = await provider.extract({
          regulator,
          circularNumberHint: circular.circularNumber,
          titleHint: circular.title,
          dateHint: circular.date,
          sourceUrl: circular.sourceUrl,
          sha256: processedDoc.sha256,
          ocrConfidence: processedDoc.ocrConfidence,
          rawText: processedDoc.text,
        });

        const regulatorSubdir = path.join("diffs", regulator.toLowerCase());
        const absSubdir = path.join(options.dataDir, regulatorSubdir);
        await mkdir(absSubdir, { recursive: true });

        const jsonRelPath = path.posix.join("diffs", regulator.toLowerCase(), `${diff.id}.json`);
        const mdRelPath = path.posix.join("diffs", regulator.toLowerCase(), `${diff.id}.md`);

        await writeFile(
          path.join(options.dataDir, jsonRelPath),
          `${JSON.stringify(diff, null, 2)}\n`,
          "utf-8",
        );
        await writeFile(
          path.join(options.dataDir, mdRelPath),
          renderRuleDiffMarkdown(diff),
          "utf-8",
        );

        manifest = upsertManifestEntry(manifest, {
          id: diff.id,
          regulator: diff.regulator,
          circular_number: diff.circular_number,
          date: diff.date,
          source_url: diff.source_url,
          sha256: diff.sha256,
          ocr_confidence: diff.ocr_confidence,
          diff_json_path: jsonRelPath,
          diff_md_path: mdRelPath,
          processed_at: new Date().toISOString(),
        });

        report.processed += 1;
        report.writtenIds.push(diff.id);
        if (diff.ocr_confidence === "low") {
          report.lowConfidenceIds.push(diff.id);
        }
      } catch (error) {
        report.errors.push({
          regulator,
          circularNumber: circular.circularNumber,
          sourceUrl: circular.sourceUrl,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  if (report.processed > 0) {
    await saveManifest(manifestPath, manifest);
  }

  return report;
}

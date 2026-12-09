import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RegulatorSchema,
  renderRuleDiffMarkdown,
  type Regulator,
  type RuleDiff,
} from "@india-policy-diff/schema";
import { resolveEmbeddedPdfUrl, stripHtmlTags } from "./adapters/base.js";
import { hasSha256, loadManifest, saveManifest, upsertManifestEntry } from "./manifest.js";
import { processDocumentInTemp } from "./pdf.js";
import {
  GeminiProvider,
  OfflineExtractorProvider,
  OllamaProvider,
  type ExtractionProvider,
} from "./providers/index.js";
import { PoliteRateLimiter } from "./rate-limiter.js";

export interface IngestUrlOptions {
  regulator: Regulator;
  sourceUrl: string;
  /** Optional local PDF/text file path (useful for WAF-blocked portals like CBDT). */
  localFilePath?: string;
  circularNumberHint?: string;
  titleHint?: string;
  dateHint?: string;
  dataDir: string;
  provider?: ExtractionProvider;
  enableOcrFallback?: boolean;
  dryRun?: boolean;
  tmpBaseDir?: string;
  fetchImpl?: typeof globalThis.fetch;
}

export interface IngestUrlResult {
  status: "written" | "duplicate" | "dry_run";
  sha256: string;
  ocrConfidence: "high" | "medium" | "low";
  ocrWarnings: string[];
  bilingualFiltered: boolean;
  diff?: RuleDiff;
}

export async function ingestSingleCircular(options: IngestUrlOptions): Promise<IngestUrlResult> {
  const manifestPath = path.join(options.dataDir, "manifest.json");
  const manifest = await loadManifest(manifestPath);

  let rawBytes: Uint8Array;
  let filenameHint: string;

  if (options.localFilePath) {
    rawBytes = new Uint8Array(await readFile(options.localFilePath));
    filenameHint = path.basename(options.localFilePath);
  } else {
    const limiter = new PoliteRateLimiter({ minDelayMs: 0 });
    const response = await limiter.fetch(options.sourceUrl, {}, options.fetchImpl);
    if (!response.ok) {
      throw new Error(
        `[${options.regulator}] Failed to fetch ${options.sourceUrl}: HTTP ${response.status}`,
      );
    }
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/html")) {
      const html = await response.text();
      const embeddedPdf = resolveEmbeddedPdfUrl(html, options.sourceUrl);
      if (embeddedPdf) {
        const pdfRes = await limiter.fetch(embeddedPdf, {}, options.fetchImpl);
        if (pdfRes.ok) {
          rawBytes = new Uint8Array(await pdfRes.arrayBuffer());
          filenameHint = path.basename(new URL(embeddedPdf).pathname) || "circular.pdf";
        } else {
          rawBytes = new TextEncoder().encode(stripHtmlTags(html));
          filenameHint = "circular.txt";
        }
      } else {
        rawBytes = new TextEncoder().encode(stripHtmlTags(html));
        filenameHint = "circular.txt";
      }
    } else {
      rawBytes = new Uint8Array(await response.arrayBuffer());
      filenameHint = path.basename(new URL(options.sourceUrl).pathname) || "circular.pdf";
    }
  }

  const processed = await processDocumentInTemp(rawBytes, filenameHint, {
    tmpBaseDir: options.tmpBaseDir ?? os.tmpdir(),
    enableOcrFallback: options.enableOcrFallback,
  });

  if (hasSha256(manifest, processed.sha256)) {
    return {
      status: "duplicate",
      sha256: processed.sha256,
      ocrConfidence: processed.ocrConfidence,
      ocrWarnings: processed.ocrWarnings,
      bilingualFiltered: processed.bilingualFiltered,
    };
  }

  if (options.dryRun) {
    return {
      status: "dry_run",
      sha256: processed.sha256,
      ocrConfidence: processed.ocrConfidence,
      ocrWarnings: processed.ocrWarnings,
      bilingualFiltered: processed.bilingualFiltered,
    };
  }

  const provider = options.provider ?? new OllamaProvider();
  const diff = await provider.extract({
    regulator: options.regulator,
    circularNumberHint: options.circularNumberHint,
    titleHint: options.titleHint,
    dateHint: options.dateHint,
    sourceUrl: options.sourceUrl,
    sha256: processed.sha256,
    ocrConfidence: processed.ocrConfidence,
    rawText: processed.text,
  });

  const regDir = path.join(options.dataDir, "diffs", diff.regulator.toLowerCase());
  await mkdir(regDir, { recursive: true });

  const jsonRel = path.posix.join("diffs", diff.regulator.toLowerCase(), `${diff.id}.json`);
  const mdRel = path.posix.join("diffs", diff.regulator.toLowerCase(), `${diff.id}.md`);

  await writeFile(path.join(options.dataDir, jsonRel), `${JSON.stringify(diff, null, 2)}\n`, "utf-8");
  await writeFile(path.join(options.dataDir, mdRel), renderRuleDiffMarkdown(diff), "utf-8");

  const updated = upsertManifestEntry(manifest, {
    id: diff.id,
    regulator: diff.regulator,
    circular_number: diff.circular_number,
    date: diff.date,
    source_url: diff.source_url,
    sha256: diff.sha256,
    ocr_confidence: diff.ocr_confidence,
    diff_json_path: jsonRel,
    diff_md_path: mdRel,
    processed_at: new Date().toISOString(),
  });
  await saveManifest(manifestPath, updated);

  return {
    status: "written",
    sha256: processed.sha256,
    ocrConfidence: processed.ocrConfidence,
    ocrWarnings: processed.ocrWarnings,
    bilingualFiltered: processed.bilingualFiltered,
    diff,
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

async function runCli() {
  const argv = process.argv.slice(2);
  const getFlag = (prefix: string): string | undefined =>
    argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);

  const regulatorRaw = getFlag("--regulator=");
  const sourceUrl = getFlag("--url=");
  if (!regulatorRaw || !sourceUrl) {
    console.error(
      "Usage: pnpm ingest-url -- --regulator=<RBI|SEBI|EPFO|CBDT|IRDAI|MCA|CBIC|TRAI> --url=<official_url> [--file=/path/to/local.pdf] [--provider=ollama|offline] [--ocr] [--dry-run]",
    );
    process.exitCode = 1;
    return;
  }

  const regulator = RegulatorSchema.parse(regulatorRaw.toUpperCase());
  const providerName = getFlag("--provider=") ?? (process.env.GEMINI_API_KEY ? "gemini" : "ollama");
  const provider =
    providerName === "offline"
      ? new OfflineExtractorProvider()
      : providerName === "gemini"
        ? new GeminiProvider()
        : new OllamaProvider();

  const result = await ingestSingleCircular({
    regulator,
    sourceUrl,
    localFilePath: getFlag("--file="),
    circularNumberHint: getFlag("--circular-number="),
    titleHint: getFlag("--title="),
    dateHint: getFlag("--date="),
    dataDir: path.resolve(getFlag("--data-dir=") ?? path.join(REPO_ROOT, "data")),
    provider,
    enableOcrFallback: argv.includes("--ocr"),
    dryRun: argv.includes("--dry-run"),
  });

  console.log(JSON.stringify(result, null, 2));
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runCli().catch((error) => {
    console.error("[india-policy-diff] ingest-url failed:", error);
    process.exitCode = 1;
  });
}

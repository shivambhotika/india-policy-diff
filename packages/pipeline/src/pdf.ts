import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { OcrConfidence } from "@india-policy-diff/schema";
import { extractText } from "unpdf";

const execFileAsync = promisify(execFile);

export interface OcrAssessment {
  confidence: OcrConfidence;
  warnings: string[];
}

export interface ProcessDocumentOptions {
  tmpBaseDir?: string;
  /** Attempt local `pdftoppm` + `tesseract` OCR inside /tmp when a scanned PDF is detected. Default: false. */
  enableOcrFallback?: boolean;
  /** Injectable OCR runner for testing or custom local OCR backends (e.g. macOS Vision). */
  ocrRunner?: (pdfPath: string, tempDir: string) => Promise<string | null>;
}

export interface ProcessedDocument {
  sha256: string;
  text: string;
  ocrConfidence: OcrConfidence;
  ocrWarnings: string[];
  ocrFallbackUsed: boolean;
  bilingualFiltered: boolean;
  byteLength: number;
  tempDirCleaned: boolean;
}

/**
 * Safely filters duplicate Hindi (Devanagari) sections from bilingual Indian government PDFs
 * ONLY when substantial English operative text (>= 400 Latin chars) is also present.
 * Never strips content from Hindi-only circulars or mixed-language paragraphs.
 */
export function filterBilingualDuplicateSections(text: string): {
  text: string;
  bilingualFiltered: boolean;
} {
  const totalDevanagari = (text.match(/[\u0900-\u097F]/g) ?? []).length;
  const totalLatin = (text.match(/[A-Za-z]/g) ?? []).length;

  // Guard: only filter when BOTH substantial Hindi and substantial English coexist
  if (totalDevanagari < 100 || totalLatin < 400) {
    return { text, bilingualFiltered: false };
  }

  const blocks = text.split(/(?:\f|\n\s*\n+)/);
  const kept: string[] = [];
  let droppedCount = 0;

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const dev = (trimmed.match(/[\u0900-\u097F]/g) ?? []).length;
    const lat = (trimmed.match(/[A-Za-z]/g) ?? []).length;
    const scriptTotal = dev + lat;

    // Drop block only if it is predominantly Devanagari (>65%) and has at least 20 Devanagari chars
    if (scriptTotal > 0 && dev >= 20 && dev / scriptTotal > 0.65) {
      droppedCount += 1;
      continue;
    }
    kept.push(trimmed);
  }

  if (droppedCount === 0 || kept.length === 0) {
    return { text, bilingualFiltered: false };
  }

  return {
    text: kept.join("\n\n").trim(),
    bilingualFiltered: true,
  };
}

export function computeSha256(bytes: Uint8Array | Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Assesses extracted text quality to detect image-only/scanned PDFs,
 * garbled CID font encodings, or sparse extraction.
 */
export function assessOcrQuality(
  text: string,
  options: { byteLength?: number; isPdf?: boolean } = {},
): OcrAssessment {
  const trimmed = text.trim();
  const warnings: string[] = [];

  if (trimmed.length < 120) {
    warnings.push("very_short_text: extracted text has fewer than 120 characters");
  }

  // Detect scanned/image-only PDFs where PDF binary size is large relative to extracted text
  if (options.isPdf && typeof options.byteLength === "number" && options.byteLength > 20_000) {
    const charsPerByte = trimmed.length / options.byteLength;
    if (trimmed.length < 300 || charsPerByte < 0.002) {
      warnings.push(
        `likely_scanned_pdf: ${trimmed.length} chars extracted from ${options.byteLength} bytes`,
      );
    }
  }

  // Detect garbled CID/font glyph extraction artifacts
  const cidMatches = trimmed.match(/\(cid:\d+\)/gi) ?? [];
  if (cidMatches.length >= 3) {
    warnings.push(`garbled_cid_glyphs: found ${cidMatches.length} unresolved (cid:*) tokens`);
  }

  const replacementChars = (trimmed.match(/\uFFFD/g) ?? []).length;
  if (replacementChars >= 5) {
    warnings.push(`unicode_replacement_chars: found ${replacementChars} replacement characters`);
  }

  const printableRatio =
    trimmed.replace(/[^\x20-\x7E\n\r\t]/g, "").length / Math.max(trimmed.length, 1);
  if (printableRatio < 0.75) {
    warnings.push(`low_printable_ratio: ${(printableRatio * 100).toFixed(1)}% ASCII printable`);
  }

  if (
    trimmed.length < 120 ||
    warnings.some(
      (w) =>
        w.startsWith("likely_scanned_pdf") ||
        w.startsWith("garbled_cid_glyphs") ||
        w.startsWith("low_printable_ratio"),
    )
  ) {
    return { confidence: "low", warnings };
  }

  if (warnings.length === 0 && printableRatio >= 0.92 && trimmed.length >= 250) {
    return { confidence: "high", warnings };
  }

  return { confidence: "medium", warnings };
}

export function estimateOcrConfidence(
  text: string,
  options: { byteLength?: number; isPdf?: boolean } = {},
): OcrConfidence {
  return assessOcrQuality(text, options).confidence;
}

function isPdfBuffer(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

/**
 * Optional zero-cloud local OCR fallback using `pdftoppm` + `tesseract` inside the
 * ephemeral /tmp directory. Gracefully returns null if either CLI is unavailable.
 */
async function runLocalTesseractOcr(pdfPath: string, tempDir: string): Promise<string | null> {
  try {
    const prefix = path.join(tempDir, "ocr-page");
    await execFileAsync("pdftoppm", ["-png", "-r", "200", "-l", "8", pdfPath, prefix], {
      timeout: 30_000,
    });
    const files = (await readdir(tempDir))
      .filter((f) => f.startsWith("ocr-page") && f.endsWith(".png"))
      .sort();
    if (files.length === 0) return null;

    const pages: string[] = [];
    for (const file of files) {
      const { stdout } = await execFileAsync(
        "tesseract",
        [path.join(tempDir, file), "stdout", "-l", "eng", "--psm", "6"],
        { timeout: 30_000 },
      );
      pages.push(stdout.trim());
    }
    const combined = pages.filter(Boolean).join("\n\n").trim();
    return combined.length > 0 ? combined : null;
  } catch {
    return null;
  }
}

/**
 * Processes a raw PDF or text buffer inside an ephemeral /tmp directory,
 * computes its sha256 digest, extracts plain text (with optional local OCR fallback),
 * and guarantees cleanup of the temporary directory in a finally block.
 */
export async function processDocumentInTemp(
  rawBytes: Uint8Array,
  filenameHint = "circular.pdf",
  tmpBaseDirOrOptions: string | ProcessDocumentOptions = os.tmpdir(),
): Promise<ProcessedDocument> {
  const opts: ProcessDocumentOptions =
    typeof tmpBaseDirOrOptions === "string"
      ? { tmpBaseDir: tmpBaseDirOrOptions }
      : tmpBaseDirOrOptions;

  const tmpBaseDir = opts.tmpBaseDir ?? os.tmpdir();
  const safeName = path.basename(filenameHint).replace(/[^a-zA-Z0-9._-]/g, "_") || "circular.pdf";
  const tempDir = await mkdtemp(path.join(tmpBaseDir, "india-policy-diff-"));
  const tempFile = path.join(tempDir, safeName);

  try {
    await writeFile(tempFile, rawBytes);
    const diskBytes = await readFile(tempFile);
    const sha256 = computeSha256(diskBytes);
    const isPdf = isPdfBuffer(diskBytes);

    let text: string;
    if (isPdf) {
      const result = await extractText(new Uint8Array(diskBytes), { mergePages: true });
      text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
    } else {
      text = Buffer.from(diskBytes).toString("utf-8");
    }

    let normalizedText = text.replace(/\r\n/g, "\n").trim();
    let ocr = assessOcrQuality(normalizedText, {
      byteLength: diskBytes.byteLength,
      isPdf,
    });
    let ocrFallbackUsed = false;

    const enableOcr = opts.enableOcrFallback ?? process.env.ENABLE_OCR_FALLBACK === "1";
    if (
      enableOcr &&
      isPdf &&
      ocr.confidence === "low" &&
      ocr.warnings.some((w) => w.startsWith("likely_scanned_pdf"))
    ) {
      const runner = opts.ocrRunner ?? runLocalTesseractOcr;
      const ocrText = await runner(tempFile, tempDir);
      if (ocrText && ocrText.trim().length > normalizedText.length) {
        normalizedText = ocrText.replace(/\r\n/g, "\n").trim();
        ocrFallbackUsed = true;
        // Re-assess extracted OCR text without the raw PDF byte-ratio penalty
        ocr = assessOcrQuality(normalizedText, { isPdf: false });
      } else {
        ocr.warnings.push("ocr_fallback_unavailable: install poppler (pdftoppm) + tesseract for local OCR");
      }
    }

    const bilingual = filterBilingualDuplicateSections(normalizedText);
    normalizedText = bilingual.text;

    return {
      sha256,
      text: normalizedText,
      ocrConfidence: ocr.confidence,
      ocrWarnings: ocr.warnings,
      ocrFallbackUsed,
      bilingualFiltered: bilingual.bilingualFiltered,
      byteLength: diskBytes.byteLength,
      tempDirCleaned: true,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

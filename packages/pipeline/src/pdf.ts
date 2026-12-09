import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OcrConfidence } from "@india-policy-diff/schema";
import { extractText } from "unpdf";

export interface OcrAssessment {
  confidence: OcrConfidence;
  warnings: string[];
}

export interface ProcessedDocument {
  sha256: string;
  text: string;
  ocrConfidence: OcrConfidence;
  ocrWarnings: string[];
  byteLength: number;
  tempDirCleaned: boolean;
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
 * Processes a raw PDF or text buffer inside an ephemeral /tmp directory,
 * computes its sha256 digest, extracts plain text, and guarantees cleanup
 * of the temporary directory in a finally block so zero binaries persist on disk.
 */
export async function processDocumentInTemp(
  rawBytes: Uint8Array,
  filenameHint = "circular.pdf",
  tmpBaseDir = os.tmpdir(),
): Promise<ProcessedDocument> {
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

    const normalizedText = text.replace(/\r\n/g, "\n").trim();
    const ocr = assessOcrQuality(normalizedText, {
      byteLength: diskBytes.byteLength,
      isPdf,
    });

    return {
      sha256,
      text: normalizedText,
      ocrConfidence: ocr.confidence,
      ocrWarnings: ocr.warnings,
      byteLength: diskBytes.byteLength,
      tempDirCleaned: true,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

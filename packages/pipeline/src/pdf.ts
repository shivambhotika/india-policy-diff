import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { OcrConfidence } from "@india-policy-diff/schema";
import { extractText } from "unpdf";

export interface ProcessedDocument {
  sha256: string;
  text: string;
  ocrConfidence: OcrConfidence;
  byteLength: number;
  tempDirCleaned: boolean;
}

export function computeSha256(bytes: Uint8Array | Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function estimateOcrConfidence(text: string): OcrConfidence {
  const trimmed = text.trim();
  if (trimmed.length < 120) {
    return "low";
  }
  const printableRatio =
    trimmed.replace(/[^\x20-\x7E\n\r\t]/g, "").length / Math.max(trimmed.length, 1);
  if (printableRatio >= 0.92 && trimmed.length >= 250) {
    return "high";
  }
  if (printableRatio >= 0.75) {
    return "medium";
  }
  return "low";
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

    let text: string;
    if (isPdfBuffer(diskBytes)) {
      const result = await extractText(new Uint8Array(diskBytes), { mergePages: true });
      text = Array.isArray(result.text) ? result.text.join("\n") : result.text;
    } else {
      text = Buffer.from(diskBytes).toString("utf-8");
    }

    const normalizedText = text.replace(/\r\n/g, "\n").trim();
    return {
      sha256,
      text: normalizedText,
      ocrConfidence: estimateOcrConfidence(normalizedText),
      byteLength: diskBytes.byteLength,
      tempDirCleaned: true,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseManifest, parseRuleDiff } from "@india-policy-diff/schema";

export interface DataValidationResult {
  valid: boolean;
  checkedRecords: number;
  lowConfidenceIds: string[];
  errors: string[];
}

const DISALLOWED_BINARY_EXTENSIONS = new Set([
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".doc",
  ".docx",
]);

async function walkFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates the entire data/ directory for PR & CI integrity:
 * - Zero binary/PDF files anywhere under data/
 * - Valid data/manifest.json with no duplicate sha256 or id
 * - Every data/diffs/<regulator>/*.json matches RuleDiffSchema, has a companion .md,
 *   and agrees with data/manifest.json
 * - No orphan manifest entries pointing to missing files
 */
export async function validateDataDirectory(dataDir: string): Promise<DataValidationResult> {
  const errors: string[] = [];
  const lowConfidenceIds: string[] = [];
  let checkedRecords = 0;

  const allFiles = await walkFiles(dataDir);
  for (const file of allFiles) {
    const ext = path.extname(file).toLowerCase();
    if (DISALLOWED_BINARY_EXTENSIONS.has(ext)) {
      errors.push(`Disallowed binary file in data/: ${path.relative(dataDir, file)}`);
    }
  }

  const manifestPath = path.join(dataDir, "manifest.json");
  let manifest;
  try {
    const raw = await readFile(manifestPath, "utf-8");
    manifest = parseManifest(JSON.parse(raw));
  } catch (error) {
    errors.push(
      `Invalid or missing manifest.json: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { valid: false, checkedRecords: 0, lowConfidenceIds, errors };
  }

  const manifestById = new Map<string, (typeof manifest.entries)[number]>();
  const seenSha = new Set<string>();

  for (const entry of manifest.entries) {
    if (manifestById.has(entry.id)) {
      errors.push(`Duplicate manifest id: ${entry.id}`);
    } else {
      manifestById.set(entry.id, entry);
    }

    if (seenSha.has(entry.sha256)) {
      errors.push(`Duplicate manifest sha256: ${entry.sha256} (id: ${entry.id})`);
    } else {
      seenSha.add(entry.sha256);
    }

    const jsonAbs = path.join(dataDir, entry.diff_json_path);
    const mdAbs = path.join(dataDir, entry.diff_md_path);
    if (!(await fileExists(jsonAbs))) {
      errors.push(`Manifest entry ${entry.id} references missing JSON: ${entry.diff_json_path}`);
    }
    if (!(await fileExists(mdAbs))) {
      errors.push(`Manifest entry ${entry.id} references missing Markdown: ${entry.diff_md_path}`);
    }
  }

  const diffsDir = path.join(dataDir, "diffs");
  const diffFiles = await walkFiles(diffsDir);
  const jsonFiles = diffFiles.filter((f) => f.endsWith(".json"));

  for (const jsonFile of jsonFiles) {
    const relJson = path.relative(dataDir, jsonFile).split(path.sep).join("/");
    let diff;
    try {
      const raw = await readFile(jsonFile, "utf-8");
      diff = parseRuleDiff(JSON.parse(raw));
      checkedRecords += 1;
    } catch (error) {
      errors.push(
        `Schema validation failed for ${relJson}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      continue;
    }

    if (diff.ocr_confidence === "low") {
      lowConfidenceIds.push(diff.id);
    }

    const companionMd = jsonFile.replace(/\.json$/, ".md");
    if (!(await fileExists(companionMd))) {
      errors.push(`Missing companion Markdown file for ${relJson}`);
    }

    const entry = manifestById.get(diff.id);
    if (!entry) {
      errors.push(`Orphan diff file not listed in manifest.json: ${relJson} (id: ${diff.id})`);
      continue;
    }

    if (entry.sha256 !== diff.sha256) {
      errors.push(`SHA-256 mismatch between ${relJson} and manifest.json for id ${diff.id}`);
    }
    if (entry.regulator !== diff.regulator) {
      errors.push(`Regulator mismatch between ${relJson} and manifest.json for id ${diff.id}`);
    }
    if (entry.circular_number !== diff.circular_number) {
      errors.push(
        `Circular number mismatch between ${relJson} and manifest.json for id ${diff.id}`,
      );
    }
    if (entry.diff_json_path !== relJson) {
      errors.push(
        `Manifest diff_json_path (${entry.diff_json_path}) does not match actual path (${relJson})`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    checkedRecords,
    lowConfidenceIds,
    errors,
  };
}

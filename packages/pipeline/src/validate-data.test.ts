import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { validateDataDirectory } from "./validate-data.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SEED_DATA_DIR = path.join(REPO_ROOT, "data");

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("validateDataDirectory", () => {
  it("validates the repository seed data/ directory cleanly", async () => {
    const result = await validateDataDirectory(SEED_DATA_DIR);
    expect(result.valid).toBe(true);
    expect(result.checkedRecords).toBeGreaterThanOrEqual(13);
    expect(result.errors).toEqual([]);
  });

  it("rejects disallowed binary PDFs and orphan JSON files in data/", async () => {
    const copyDir = await mkdtemp(path.join(os.tmpdir(), "ipd-validate-"));
    tempDirs.push(copyDir);
    await cp(SEED_DATA_DIR, copyDir, { recursive: true });

    // Inject a disallowed PDF binary
    await writeFile(path.join(copyDir, "diffs/rbi/leak.pdf"), "%PDF-1.4 fake", "utf-8");

    // Inject an orphan diff JSON not listed in manifest.json
    const orphanDiff = {
      id: "rbi-2025-10-01-orphan",
      regulator: "RBI",
      circular_number: "RBI/2025-26/999",
      title: "Orphan Circular",
      date: "2025-10-01",
      effective_date: "2025-10-01",
      what_changed: "An orphan circular not indexed in manifest.json.",
      superseded_circulars: [],
      affected_entities: ["Banks"],
      source_url: "https://www.rbi.org.in/orphan",
      sha256: "d".repeat(64),
      ocr_confidence: "high",
      changes: [
        {
          clause: "Clause 1",
          previous_rule: "Old rule",
          new_rule: "New rule",
          impact: "Impact",
        },
      ],
    };
    await writeFile(
      path.join(copyDir, "diffs/rbi/rbi-2025-10-01-orphan.json"),
      JSON.stringify(orphanDiff),
      "utf-8",
    );

    const result = await validateDataDirectory(copyDir);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("Disallowed binary file"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Orphan diff file"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Missing companion Markdown"))).toBe(true);
  });
});

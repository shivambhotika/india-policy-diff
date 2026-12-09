import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Manifest,
  type ManifestEntry,
  ManifestSchema,
  parseManifest,
} from "@india-policy-diff/schema";

export function createEmptyManifest(now = new Date().toISOString()): Manifest {
  return {
    version: 1,
    updated_at: now,
    entries: [],
  };
}

export async function loadManifest(manifestPath: string): Promise<Manifest> {
  try {
    const raw = await readFile(manifestPath, "utf-8");
    return parseManifest(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return createEmptyManifest();
    }
    throw error;
  }
}

export async function saveManifest(manifestPath: string, manifest: Manifest): Promise<void> {
  const validated = ManifestSchema.parse(manifest);
  await mkdir(path.dirname(manifestPath), { recursive: true });
  const sorted: Manifest = {
    ...validated,
    entries: [...validated.entries].sort((a, b) =>
      b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    ),
  };
  await writeFile(manifestPath, `${JSON.stringify(sorted, null, 2)}\n`, "utf-8");
}

export function hasSha256(manifest: Manifest, sha256: string): boolean {
  return manifest.entries.some((entry) => entry.sha256 === sha256);
}

export function hasSourceUrl(manifest: Manifest, sourceUrl: string): boolean {
  const normalized = sourceUrl.trim().toLowerCase();
  return manifest.entries.some((entry) => entry.source_url.trim().toLowerCase() === normalized);
}

export function upsertManifestEntry(
  manifest: Manifest,
  entry: ManifestEntry,
  now = new Date().toISOString(),
): Manifest {
  const filtered = manifest.entries.filter(
    (existing) => existing.sha256 !== entry.sha256 && existing.id !== entry.id,
  );
  return {
    version: 1,
    updated_at: now,
    entries: [...filtered, entry],
  };
}

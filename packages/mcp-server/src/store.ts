import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  parseManifest,
  parseRuleDiff,
  renderRuleDiffMarkdown,
  type Manifest,
  type Regulator,
  type RuleDiff,
} from "@india-policy-diff/schema";
import { Bm25Index, normalizeCircularRef } from "./bm25.js";

export interface SearchCircularsParams {
  query?: string;
  regulator?: Regulator;
  affected_entity?: string;
  from_date?: string;
  to_date?: string;
  limit?: number;
}

export interface RankedSearchResult {
  diff: RuleDiff;
  score: number;
  is_superseded: boolean;
}

export interface ListRecentChangesParams {
  regulator?: Regulator;
  sort_by?: "date" | "effective_date";
  limit?: number;
}

export interface ComplianceChecklistParams {
  entity?: string;
  regulator?: Regulator;
  since_date?: string;
  include_superseded?: boolean;
  limit?: number;
}

export interface ComplianceChecklistItem {
  id: string;
  resource_uri: string;
  regulator: Regulator;
  circular_number: string;
  title: string;
  effective_date: string;
  affected_entities: string[];
  is_superseded: boolean;
  ocr_confidence: "high" | "medium" | "low";
  actions: Array<{
    clause: string;
    action_required: string;
    impact: string;
  }>;
  source_url: string;
}

export interface ComplianceChecklistResult {
  active_obligations: number;
  excluded_superseded_count: number;
  items: ComplianceChecklistItem[];
}

export interface SupersessionResult {
  query: string;
  found: boolean;
  circular?: {
    id: string;
    regulator: Regulator;
    circular_number: string;
    title: string;
    date: string;
    effective_date: string;
  };
  is_superseded: boolean;
  superseded_by: Array<{
    id: string;
    regulator: Regulator;
    circular_number: string;
    title: string;
    date: string;
    effective_date: string;
  }>;
  supersedes: string[];
  latest_in_chain?: {
    id: string;
    regulator: Regulator;
    circular_number: string;
    date: string;
  };
}

function normalizeRef(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

async function collectJsonFiles(dir: string): Promise<string[]> {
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
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsonFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }
  return files;
}

interface StoreCache {
  manifestMtimeMs: number;
  records: RuleDiff[];
  bm25: Bm25Index;
  supersededRefs: Set<string>;
}

export class PolicyDiffStore {
  private cache: StoreCache | null = null;

  constructor(readonly dataDir: string) {}

  invalidateCache(): void {
    this.cache = null;
  }

  private async getManifestMtimeMs(): Promise<number> {
    try {
      const s = await stat(path.join(this.dataDir, "manifest.json"));
      return s.mtimeMs;
    } catch {
      return -1;
    }
  }

  private async getCache(): Promise<StoreCache> {
    const mtimeMs = await this.getManifestMtimeMs();
    if (this.cache && this.cache.manifestMtimeMs === mtimeMs && mtimeMs !== -1) {
      return this.cache;
    }

    const diffsRoot = path.join(this.dataDir, "diffs");
    const files = await collectJsonFiles(diffsRoot);
    const records: RuleDiff[] = [];

    for (const file of files) {
      const raw = await readFile(file, "utf-8");
      records.push(parseRuleDiff(JSON.parse(raw)));
    }

    records.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

    const supersededRefs = new Set<string>();
    for (const record of records) {
      for (const ref of record.superseded_circulars) {
        supersededRefs.add(normalizeRef(ref));
      }
    }

    const built: StoreCache = {
      manifestMtimeMs: mtimeMs,
      records,
      bm25: new Bm25Index(records),
      supersededRefs,
    };
    this.cache = built;
    return built;
  }

  async loadManifest(): Promise<Manifest> {
    const raw = await readFile(path.join(this.dataDir, "manifest.json"), "utf-8");
    return parseManifest(JSON.parse(raw));
  }

  async loadAllDiffs(): Promise<RuleDiff[]> {
    const { records } = await this.getCache();
    return records;
  }

  async searchCircularsRanked(params: SearchCircularsParams = {}): Promise<RankedSearchResult[]> {
    const { records, bm25, supersededRefs } = await this.getCache();
    const entity = params.affected_entity?.trim().toLowerCase();
    const limit = params.limit ?? 20;

    const filtered = records.filter((record) => {
      if (params.regulator && record.regulator !== params.regulator) return false;
      if (params.from_date && record.date < params.from_date) return false;
      if (params.to_date && record.date > params.to_date) return false;
      if (
        entity &&
        !record.affected_entities.some((item) => item.toLowerCase().includes(entity))
      ) {
        return false;
      }
      return true;
    });

    const isSuperseded = (r: RuleDiff) =>
      supersededRefs.has(normalizeRef(r.id)) ||
      supersededRefs.has(normalizeRef(r.circular_number));

    const query = params.query?.trim();
    if (!query) {
      return filtered.slice(0, limit).map((diff) => ({
        diff,
        score: 0,
        is_superseded: isSuperseded(diff),
      }));
    }

    const candidateIds = new Set(filtered.map((r) => r.id));
    const scored = bm25.score(query, candidateIds).slice(0, limit);
    return scored.map(({ diff, score }) => ({
      diff,
      score,
      is_superseded: isSuperseded(diff),
    }));
  }

  async searchCirculars(params: SearchCircularsParams = {}): Promise<RuleDiff[]> {
    const ranked = await this.searchCircularsRanked(params);
    return ranked.map((r) => r.diff);
  }

  async getCircularDiff(
    identifier: string,
    includeMarkdown = false,
  ): Promise<{ diff: RuleDiff; markdown?: string } | null> {
    const all = await this.loadAllDiffs();
    const needle = normalizeRef(identifier);
    const compactNeedle = normalizeCircularRef(identifier);
    const match = all.find(
      (record) =>
        normalizeRef(record.id) === needle ||
        normalizeRef(record.circular_number) === needle ||
        (compactNeedle.length >= 6 &&
          normalizeCircularRef(record.circular_number) === compactNeedle),
    );
    if (!match) {
      return null;
    }
    return {
      diff: match,
      ...(includeMarkdown ? { markdown: renderRuleDiffMarkdown(match) } : {}),
    };
  }

  async getComplianceChecklist(
    params: ComplianceChecklistParams = {},
  ): Promise<ComplianceChecklistResult> {
    const { records, supersededRefs } = await this.getCache();
    const entityNeedle = params.entity?.trim().toLowerCase();
    const includeSuperseded = params.include_superseded ?? false;
    const limit = params.limit ?? 25;

    let excludedSuperseded = 0;
    const items: ComplianceChecklistItem[] = [];

    for (const record of records) {
      if (params.regulator && record.regulator !== params.regulator) continue;
      if (params.since_date && record.effective_date < params.since_date) continue;
      if (
        entityNeedle &&
        !record.affected_entities.some((e) => e.toLowerCase().includes(entityNeedle))
      ) {
        continue;
      }

      const isSuperseded =
        supersededRefs.has(normalizeRef(record.id)) ||
        supersededRefs.has(normalizeRef(record.circular_number));

      if (isSuperseded && !includeSuperseded) {
        excludedSuperseded += 1;
        continue;
      }

      const actions = record.changes.map((c) => ({
        clause: c.clause,
        action_required: c.action_required ?? c.new_rule,
        impact: c.impact,
      }));

      items.push({
        id: record.id,
        resource_uri: `policy://diff/${record.id}`,
        regulator: record.regulator,
        circular_number: record.circular_number,
        title: record.title,
        effective_date: record.effective_date,
        affected_entities: record.affected_entities,
        is_superseded: isSuperseded,
        ocr_confidence: record.ocr_confidence,
        actions,
        source_url: record.source_url,
      });
    }

    items.sort(
      (a, b) => b.effective_date.localeCompare(a.effective_date) || a.id.localeCompare(b.id),
    );

    const sliced = items.slice(0, limit);
    return {
      active_obligations: sliced.length,
      excluded_superseded_count: excludedSuperseded,
      items: sliced,
    };
  }

  async listRecentChanges(params: ListRecentChangesParams = {}): Promise<RuleDiff[]> {
    const all = await this.loadAllDiffs();
    const sortBy = params.sort_by ?? "date";
    const limit = params.limit ?? 10;

    return all
      .filter((record) => !params.regulator || record.regulator === params.regulator)
      .sort((a, b) => b[sortBy].localeCompare(a[sortBy]) || a.id.localeCompare(b.id))
      .slice(0, limit);
  }

  async checkRuleSupersession(identifier: string): Promise<SupersessionResult> {
    const all = await this.loadAllDiffs();
    const needle = normalizeRef(identifier);

    const target = all.find(
      (record) =>
        normalizeRef(record.id) === needle ||
        normalizeRef(record.circular_number) === needle,
    );

    const targetRefs = new Set<string>([needle]);
    if (target) {
      targetRefs.add(normalizeRef(target.id));
      targetRefs.add(normalizeRef(target.circular_number));
    }

    // Traverse supersession chain transitively (A superseded by B superseded by C)
    const supersededBy: RuleDiff[] = [];
    const seenIds = new Set<string>();
    const frontier = new Set<string>(targetRefs);

    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const candidate of all) {
        if (seenIds.has(candidate.id)) continue;
        if (target && candidate.id === target.id) continue;

        const matchesFrontier = candidate.superseded_circulars.some((ref) =>
          frontier.has(normalizeRef(ref)),
        );
        if (matchesFrontier) {
          seenIds.add(candidate.id);
          supersededBy.push(candidate);
          frontier.add(normalizeRef(candidate.id));
          frontier.add(normalizeRef(candidate.circular_number));
          expanded = true;
        }
      }
    }

    supersededBy.sort((a, b) => a.date.localeCompare(b.date));
    const latest = supersededBy.at(-1);

    return {
      query: identifier,
      found: Boolean(target || supersededBy.length > 0),
      ...(target
        ? {
            circular: {
              id: target.id,
              regulator: target.regulator,
              circular_number: target.circular_number,
              title: target.title,
              date: target.date,
              effective_date: target.effective_date,
            },
          }
        : {}),
      is_superseded: supersededBy.length > 0,
      superseded_by: supersededBy.map((item) => ({
        id: item.id,
        regulator: item.regulator,
        circular_number: item.circular_number,
        title: item.title,
        date: item.date,
        effective_date: item.effective_date,
      })),
      supersedes: target ? target.superseded_circulars : [],
      ...(latest
        ? {
            latest_in_chain: {
              id: latest.id,
              regulator: latest.regulator,
              circular_number: latest.circular_number,
              date: latest.date,
            },
          }
        : {}),
    };
  }
}

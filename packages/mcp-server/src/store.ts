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
  domain?: string;
  form?: string;
  /** Indian Financial Year e.g. "2024-25" or "FY 2024-25" (Apr 1 – Mar 31). */
  fy?: string;
  /** Indian Assessment Year e.g. "2025-26" or "AY 2025-26" (maps to preceding FY). */
  ay?: string;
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
  domain?: string;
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
  forms: string[];
  penalty_for_non_compliance?: string;
  review_status?: "ai_extracted" | "community_verified";
  is_superseded: boolean;
  ocr_confidence: "high" | "medium" | "low";
  actions: Array<{
    clause: string;
    action_required: string;
    impact: string;
  }>;
  source_url: string;
}

export interface CitationAuditResult {
  total_citations_found: number;
  active_count: number;
  amended_count: number;
  superseded_count: number;
  not_found_count: number;
  results: CitationVerificationResult[];
}

export interface ComplianceChecklistResult {
  active_obligations: number;
  excluded_superseded_count: number;
  items: ComplianceChecklistItem[];
}

export type CitationVerificationStatus =
  | "VERIFIED_ACTIVE"
  | "VERIFIED_SUPERSEDED"
  | "VERIFIED_AMENDED"
  | "NOT_FOUND_IN_INDEX";

export interface CitationVerificationResult {
  query: string;
  status: CitationVerificationStatus;
  advisory: string;
  circular?: {
    id: string;
    resource_uri: string;
    regulator: Regulator;
    circular_number: string;
    title: string;
    date: string;
    effective_date: string;
    ocr_confidence: "high" | "medium" | "low";
    sha256: string;
    source_url: string;
  };
  superseded_by: Array<{
    id: string;
    circular_number: string;
    effective_date: string;
  }>;
  amended_by: Array<{
    id: string;
    circular_number: string;
    effective_date: string;
  }>;
  latest_in_chain?: {
    id: string;
    circular_number: string;
    effective_date: string;
  };
}

export interface RuleTimelineResult {
  query: string;
  as_of_date?: string;
  events: Array<{
    id: string;
    resource_uri: string;
    regulator: Regulator;
    circular_number: string;
    title: string;
    date: string;
    effective_date: string;
    what_changed: string;
    is_superseded: boolean;
    superseded_circulars: string[];
    amended_circulars: string[];
    numeric_changes: NonNullable<RuleDiff["numeric_changes"]>;
  }>;
  active_event_as_of?: {
    id: string;
    circular_number: string;
    effective_date: string;
    what_changed: string;
    numeric_changes: NonNullable<RuleDiff["numeric_changes"]>;
  };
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

/**
 * Parses an Indian Financial Year ("2024-25" / "FY 2024-25") or Assessment Year
 * ("2025-26" / "AY 2025-26", which maps to the preceding FY) into Apr 1 – Mar 31 bounds.
 */
export function parseIndianFiscalYear(
  fy?: string,
  ay?: string,
): { start: string; end: string; label: string } | null {
  const raw = fy?.trim() || ay?.trim();
  if (!raw) return null;
  const isAy = !fy && Boolean(ay);
  const match = raw.match(/(?:FY|AY)?\s*(20\d{2})\s*[-/]\s*(\d{2,4})/i);
  if (!match?.[1]) return null;

  let startYear = Number.parseInt(match[1], 10);
  if (isAy) startYear -= 1;
  const endYear = startYear + 1;
  return {
    start: `${startYear}-04-01`,
    end: `${endYear}-03-31`,
    label: `FY ${startYear}-${String(endYear).slice(-2)}`,
  };
}

const CITATION_EXTRACT_PATTERNS: RegExp[] = [
  /\bRBI\/(?:[A-Z0-9-]+\/)?\d{4}-\d{2}\/\d+\b/gi,
  /\bNo\.\s*FEMA\.[A-Z0-9()./-]+\b/gi,
  /\bSEBI\/HO\/[A-Z0-9/_-]+\/\d+\b/gi,
  /\bIRDAI\/[A-Z0-9/_-]+\/\d{4}(?:-\d{2})?\/\d+\b/gi,
  /\bEPFO\/[A-Z0-9/_-]+\/\d+\b/gi,
  /\b(?:CBDT|CBIC)?\s*Circular\s+No\.?\s*\d+(?:\/\d+)?\/\d{4}(?:-GST)?\b/gi,
  /\bGeneral\s+Circular\s+No\.?\s*\d+\/\d{4}\b/gi,
  /\bNotification\s+No\.?\s*\d+\/\d{4}(?:-Central\s+Tax)?\b/gi,
  /\bF\.\s*No\.?\s*[A-Z0-9()-]+(?:\/[A-Z0-9()-]+)+\b/gi,
];

export function extractIndianCitations(text: string): string[] {
  const found = new Map<string, string>();
  for (const regex of CITATION_EXTRACT_PATTERNS) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const cleaned = match[0].replace(/[.,;:)]+$/, "").replace(/\s+/g, " ").trim();
      const key = normalizeCircularRef(cleaned);
      if (key.length >= 6 && !found.has(key)) {
        found.set(key, cleaned);
      }
    }
  }
  return Array.from(found.values());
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

export interface PolicyDiffStoreOptions {
  dataDir?: string;
  /** Optional remote static API base URL (e.g. GitHub Pages URL) for zero-clone MCP mode. */
  remoteBaseUrl?: string;
  /** In-memory TTL in milliseconds for remote snapshot mode (default: 15 minutes). */
  cacheTtlMs?: number;
  fetchImpl?: typeof globalThis.fetch;
}

interface StoreCache {
  manifestMtimeMs: number;
  fetchedAtMs: number;
  records: RuleDiff[];
  manifest?: Manifest;
  bm25: Bm25Index;
  supersededRefs: Set<string>;
}

export class PolicyDiffStore {
  readonly dataDir?: string;
  readonly remoteBaseUrl?: string;
  readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private cache: StoreCache | null = null;

  constructor(dataDirOrOptions: string | PolicyDiffStoreOptions) {
    if (typeof dataDirOrOptions === "string") {
      this.dataDir = dataDirOrOptions;
      this.cacheTtlMs = 15 * 60 * 1000;
      this.fetchImpl = globalThis.fetch;
    } else {
      this.dataDir = dataDirOrOptions.dataDir;
      this.remoteBaseUrl = dataDirOrOptions.remoteBaseUrl?.replace(/\/+$/, "");
      this.cacheTtlMs = dataDirOrOptions.cacheTtlMs ?? 15 * 60 * 1000;
      this.fetchImpl = dataDirOrOptions.fetchImpl ?? globalThis.fetch;
    }
  }

  invalidateCache(): void {
    this.cache = null;
  }

  private async getManifestMtimeMs(): Promise<number> {
    if (!this.dataDir) return -1;
    try {
      const s = await stat(path.join(this.dataDir, "manifest.json"));
      return s.mtimeMs;
    } catch {
      return -1;
    }
  }

  private buildCacheFromRecords(
    records: RuleDiff[],
    manifestMtimeMs: number,
    manifest?: Manifest,
  ): StoreCache {
    const sorted = [...records].sort(
      (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    );
    const supersededRefs = new Set<string>();
    for (const record of sorted) {
      for (const ref of record.superseded_circulars) {
        supersededRefs.add(normalizeRef(ref));
      }
    }
    const built: StoreCache = {
      manifestMtimeMs,
      fetchedAtMs: Date.now(),
      records: sorted,
      manifest,
      bm25: new Bm25Index(sorted),
      supersededRefs,
    };
    this.cache = built;
    return built;
  }

  private async getCache(): Promise<StoreCache> {
    if (this.remoteBaseUrl) {
      if (this.cache && Date.now() - this.cache.fetchedAtMs < this.cacheTtlMs) {
        return this.cache;
      }
      const res = await this.fetchImpl(`${this.remoteBaseUrl}/api/v1/latest.json`);
      if (!res.ok) {
        throw new Error(
          `Failed to fetch remote policy snapshot from ${this.remoteBaseUrl}/api/v1/latest.json: HTTP ${res.status}`,
        );
      }
      const payload = (await res.json()) as { items?: unknown[] };
      const records = (payload.items ?? []).map((item) => parseRuleDiff(item));
      return this.buildCacheFromRecords(records, -1);
    }

    const mtimeMs = await this.getManifestMtimeMs();
    if (this.cache && this.cache.manifestMtimeMs === mtimeMs && mtimeMs !== -1) {
      return this.cache;
    }

    const diffsRoot = path.join(this.dataDir ?? "data", "diffs");
    const files = await collectJsonFiles(diffsRoot);
    const records: RuleDiff[] = [];

    for (const file of files) {
      const raw = await readFile(file, "utf-8");
      records.push(parseRuleDiff(JSON.parse(raw)));
    }

    return this.buildCacheFromRecords(records, mtimeMs);
  }

  async loadManifest(): Promise<Manifest> {
    if (this.remoteBaseUrl) {
      const res = await this.fetchImpl(`${this.remoteBaseUrl}/api/v1/manifest.json`);
      if (!res.ok) {
        throw new Error(
          `Failed to fetch remote manifest from ${this.remoteBaseUrl}/api/v1/manifest.json: HTTP ${res.status}`,
        );
      }
      return parseManifest(await res.json());
    }
    const raw = await readFile(path.join(this.dataDir ?? "data", "manifest.json"), "utf-8");
    return parseManifest(JSON.parse(raw));
  }

  async loadAllDiffs(): Promise<RuleDiff[]> {
    const { records } = await this.getCache();
    return records;
  }

  async searchCircularsRanked(params: SearchCircularsParams = {}): Promise<RankedSearchResult[]> {
    const { records, bm25, supersededRefs } = await this.getCache();
    const entity = params.affected_entity?.trim().toLowerCase();
    const domain = params.domain?.trim().toLowerCase();
    const formNeedle = params.form?.trim().toLowerCase();
    const fiscal = parseIndianFiscalYear(params.fy, params.ay);
    const fromDate = params.from_date ?? fiscal?.start;
    const toDate = params.to_date ?? fiscal?.end;
    const limit = params.limit ?? 20;

    const filtered = records.filter((record) => {
      if (params.regulator && record.regulator !== params.regulator) return false;
      if (fromDate && record.date < fromDate) return false;
      if (toDate && record.date > toDate) return false;
      if (
        entity &&
        !record.affected_entities.some((item) => item.toLowerCase().includes(entity))
      ) {
        return false;
      }
      if (
        domain &&
        !(record.domains ?? []).some((item) => item.toLowerCase().includes(domain))
      ) {
        return false;
      }
      if (
        formNeedle &&
        !(record.forms ?? []).some((item) => item.toLowerCase().includes(formNeedle))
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
    const domainNeedle = params.domain?.trim().toLowerCase();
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
      if (
        domainNeedle &&
        !(record.domains ?? []).some((d) => d.toLowerCase().includes(domainNeedle))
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
        forms: record.forms ?? [],
        ...(record.penalty_for_non_compliance
          ? { penalty_for_non_compliance: record.penalty_for_non_compliance }
          : {}),
        ...(record.review_status ? { review_status: record.review_status } : {}),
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

  async verifyCitation(identifier: string): Promise<CitationVerificationResult> {
    const all = await this.loadAllDiffs();
    const match = await this.getCircularDiff(identifier, false);
    const supersession = await this.checkRuleSupersession(identifier);

    const targetRefs = new Set<string>([
      normalizeRef(identifier),
      normalizeCircularRef(identifier),
    ]);
    if (match) {
      targetRefs.add(normalizeRef(match.diff.id));
      targetRefs.add(normalizeRef(match.diff.circular_number));
      targetRefs.add(normalizeCircularRef(match.diff.circular_number));
    }

    const amendedBy = all
      .filter(
        (candidate) =>
          (!match || candidate.id !== match.diff.id) &&
          (candidate.amended_circulars ?? []).some(
            (ref) => targetRefs.has(normalizeRef(ref)) || targetRefs.has(normalizeCircularRef(ref)),
          ),
      )
      .sort((a, b) => a.effective_date.localeCompare(b.effective_date));

    const circularSummary = match
      ? {
          id: match.diff.id,
          resource_uri: `policy://diff/${match.diff.id}`,
          regulator: match.diff.regulator,
          circular_number: match.diff.circular_number,
          title: match.diff.title,
          date: match.diff.date,
          effective_date: match.diff.effective_date,
          ocr_confidence: match.diff.ocr_confidence,
          sha256: match.diff.sha256,
          source_url: match.diff.source_url,
        }
      : undefined;

    if (!match && !supersession.is_superseded && amendedBy.length === 0) {
      return {
        query: identifier,
        status: "NOT_FOUND_IN_INDEX",
        advisory:
          "Circular not found in the local india-policy-diff index. Do not assume non-existence; verify directly on the official regulator portal.",
        superseded_by: [],
        amended_by: [],
      };
    }

    if (supersession.is_superseded) {
      const latest = supersession.superseded_by.at(-1)!;
      return {
        query: identifier,
        status: "VERIFIED_SUPERSEDED",
        advisory: `Superseded by ${latest.circular_number} (effective ${latest.effective_date}). Do not rely on this circular as current law.`,
        ...(circularSummary ? { circular: circularSummary } : {}),
        superseded_by: supersession.superseded_by.map((s) => ({
          id: s.id,
          circular_number: s.circular_number,
          effective_date: s.effective_date,
        })),
        amended_by: amendedBy.map((a) => ({
          id: a.id,
          circular_number: a.circular_number,
          effective_date: a.effective_date,
        })),
        latest_in_chain: {
          id: latest.id,
          circular_number: latest.circular_number,
          effective_date: latest.effective_date,
        },
      };
    }

    if (amendedBy.length > 0) {
      const latestAmendment = amendedBy.at(-1)!;
      return {
        query: identifier,
        status: "VERIFIED_AMENDED",
        advisory: `Active but partially amended by ${latestAmendment.circular_number} (effective ${latestAmendment.effective_date}). Review both circulars together.`,
        ...(circularSummary ? { circular: circularSummary } : {}),
        superseded_by: [],
        amended_by: amendedBy.map((a) => ({
          id: a.id,
          circular_number: a.circular_number,
          effective_date: a.effective_date,
        })),
        latest_in_chain: {
          id: latestAmendment.id,
          circular_number: latestAmendment.circular_number,
          effective_date: latestAmendment.effective_date,
        },
      };
    }

    return {
      query: identifier,
      status: "VERIFIED_ACTIVE",
      advisory: `Verified active in index (effective ${match!.diff.effective_date}, ocr_confidence=${match!.diff.ocr_confidence}).`,
      circular: circularSummary,
      superseded_by: [],
      amended_by: [],
    };
  }

  async auditCitationsInText(text: string): Promise<CitationAuditResult> {
    const citations = extractIndianCitations(text);
    const results: CitationVerificationResult[] = [];
    for (const cite of citations) {
      results.push(await this.verifyCitation(cite));
    }
    return {
      total_citations_found: results.length,
      active_count: results.filter((r) => r.status === "VERIFIED_ACTIVE").length,
      amended_count: results.filter((r) => r.status === "VERIFIED_AMENDED").length,
      superseded_count: results.filter((r) => r.status === "VERIFIED_SUPERSEDED").length,
      not_found_count: results.filter((r) => r.status === "NOT_FOUND_IN_INDEX").length,
      results,
    };
  }

  async getRuleTimeline(
    queryOrIdentifier: string,
    asOfDate?: string,
    fy?: string,
    ay?: string,
  ): Promise<RuleTimelineResult> {
    const fiscal = parseIndianFiscalYear(fy, ay);
    const effectiveAsOf = asOfDate ?? fiscal?.end;
    const { supersededRefs } = await this.getCache();
    const direct = await this.getCircularDiff(queryOrIdentifier, false);

    let chain: RuleDiff[] = [];
    if (direct) {
      const collected = new Map<string, RuleDiff>([[direct.diff.id, direct.diff]]);
      // Forward supersessions
      const fwd = await this.checkRuleSupersession(direct.diff.circular_number);
      for (const s of fwd.superseded_by) {
        const loaded = await this.getCircularDiff(s.id, false);
        if (loaded) collected.set(loaded.diff.id, loaded.diff);
      }
      // Backward ancestors
      for (const ref of [
        ...direct.diff.superseded_circulars,
        ...(direct.diff.amended_circulars ?? []),
      ]) {
        const ancestor = await this.getCircularDiff(ref, false);
        if (ancestor) collected.set(ancestor.diff.id, ancestor.diff);
      }
      chain = Array.from(collected.values());
    } else {
      const ranked = await this.searchCircularsRanked({ query: queryOrIdentifier, limit: 10 });
      chain = ranked.map((r) => r.diff);
    }

    chain.sort((a, b) => a.effective_date.localeCompare(b.effective_date) || a.date.localeCompare(b.date));

    const events = chain.map((d) => ({
      id: d.id,
      resource_uri: `policy://diff/${d.id}`,
      regulator: d.regulator,
      circular_number: d.circular_number,
      title: d.title,
      date: d.date,
      effective_date: d.effective_date,
      what_changed: d.what_changed,
      is_superseded:
        supersededRefs.has(normalizeRef(d.id)) ||
        supersededRefs.has(normalizeRef(d.circular_number)),
      superseded_circulars: d.superseded_circulars,
      amended_circulars: d.amended_circulars ?? [],
      numeric_changes: d.numeric_changes ?? [],
    }));

    const effectiveCutoff = effectiveAsOf ?? new Date().toISOString().slice(0, 10);
    const activeEvent = [...events]
      .filter((e) => e.effective_date <= effectiveCutoff)
      .at(-1);

    return {
      query: queryOrIdentifier,
      ...(effectiveAsOf ? { as_of_date: effectiveAsOf } : {}),
      events,
      ...(activeEvent
        ? {
            active_event_as_of: {
              id: activeEvent.id,
              circular_number: activeEvent.circular_number,
              effective_date: activeEvent.effective_date,
              what_changed: activeEvent.what_changed,
              numeric_changes: activeEvent.numeric_changes,
            },
          }
        : {}),
    };
  }
}

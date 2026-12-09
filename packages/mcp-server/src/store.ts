import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  parseRuleDiff,
  renderRuleDiffMarkdown,
  type Regulator,
  type RuleDiff,
} from "@india-policy-diff/schema";

export interface SearchCircularsParams {
  query?: string;
  regulator?: Regulator;
  affected_entity?: string;
  from_date?: string;
  to_date?: string;
  limit?: number;
}

export interface ListRecentChangesParams {
  regulator?: Regulator;
  sort_by?: "date" | "effective_date";
  limit?: number;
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

export class PolicyDiffStore {
  constructor(readonly dataDir: string) {}

  async loadAllDiffs(): Promise<RuleDiff[]> {
    const diffsRoot = path.join(this.dataDir, "diffs");
    const files = await collectJsonFiles(diffsRoot);
    const records: RuleDiff[] = [];

    for (const file of files) {
      const raw = await readFile(file, "utf-8");
      records.push(parseRuleDiff(JSON.parse(raw)));
    }

    return records.sort(
      (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    );
  }

  async searchCirculars(params: SearchCircularsParams = {}): Promise<RuleDiff[]> {
    const all = await this.loadAllDiffs();
    const query = params.query?.trim().toLowerCase();
    const entity = params.affected_entity?.trim().toLowerCase();
    const limit = params.limit ?? 20;

    return all
      .filter((record) => {
        if (params.regulator && record.regulator !== params.regulator) {
          return false;
        }
        if (params.from_date && record.date < params.from_date) {
          return false;
        }
        if (params.to_date && record.date > params.to_date) {
          return false;
        }
        if (
          entity &&
          !record.affected_entities.some((item) => item.toLowerCase().includes(entity))
        ) {
          return false;
        }
        if (query) {
          const haystack = [
            record.id,
            record.circular_number,
            record.title,
            record.what_changed,
            ...record.affected_entities,
            ...record.superseded_circulars,
            ...record.changes.flatMap((c) => [c.clause, c.previous_rule, c.new_rule, c.impact]),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(query)) {
            return false;
          }
        }
        return true;
      })
      .slice(0, limit);
  }

  async getCircularDiff(
    identifier: string,
    includeMarkdown = false,
  ): Promise<{ diff: RuleDiff; markdown?: string } | null> {
    const all = await this.loadAllDiffs();
    const needle = normalizeRef(identifier);
    const match = all.find(
      (record) =>
        normalizeRef(record.id) === needle ||
        normalizeRef(record.circular_number) === needle,
    );
    if (!match) {
      return null;
    }
    return {
      diff: match,
      ...(includeMarkdown ? { markdown: renderRuleDiffMarkdown(match) } : {}),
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

import type { RuleDiff } from "@india-policy-diff/schema";

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "to",
  "with",
]);

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  // Keep compound tokens like "t+0", "pe-tm", "194a", "pas-6", "gstr-2b" as well as split words
  const rawMatches = lower.match(/[a-z0-9]+(?:[+-][a-z0-9]+)*/g) ?? [];
  for (const token of rawMatches) {
    if (token.length <= 1 || STOPWORDS.has(token)) continue;
    tokens.push(token);
    if (token.includes("-") || token.includes("+")) {
      for (const part of token.split(/[+-]/)) {
        if (part.length > 1 && !STOPWORDS.has(part)) {
          tokens.push(part);
        }
      }
    }
  }
  return tokens;
}

interface IndexedDoc {
  diff: RuleDiff;
  termFreqs: Map<string, number>;
  length: number;
  normalizedNumber: string;
  normalizedId: string;
}

function repeatTokens(text: string, weight: number): string[] {
  const base = tokenize(text);
  if (weight <= 1) return base;
  const weighted: string[] = [];
  for (let i = 0; i < weight; i += 1) {
    weighted.push(...base);
  }
  return weighted;
}

/**
 * Lightweight, zero-dependency Okapi BM25 index with regulatory field boosting:
 * circular_number (4x) > title (3x) > affected_entities (2x) > what_changed (2x) > changes (1x).
 */
export class Bm25Index {
  private readonly docs: IndexedDoc[] = [];
  private readonly docFreq = new Map<string, number>();
  private readonly avgDocLength: number;
  private readonly k1 = 1.5;
  private readonly b = 0.75;

  constructor(records: RuleDiff[]) {
    let totalLength = 0;

    for (const diff of records) {
      const tokens = [
        ...repeatTokens(diff.circular_number, 4),
        ...repeatTokens(diff.title, 3),
        ...repeatTokens(diff.affected_entities.join(" "), 2),
        ...repeatTokens(diff.what_changed, 2),
        ...repeatTokens(diff.regulator, 2),
        ...repeatTokens(diff.superseded_circulars.join(" "), 1),
        ...repeatTokens(
          diff.changes
            .flatMap((c) => [c.clause, c.previous_rule, c.new_rule, c.impact, c.action_required ?? ""])
            .join(" "),
          1,
        ),
      ];

      const termFreqs = new Map<string, number>();
      for (const token of tokens) {
        termFreqs.set(token, (termFreqs.get(token) ?? 0) + 1);
      }

      for (const term of termFreqs.keys()) {
        this.docFreq.set(term, (this.docFreq.get(term) ?? 0) + 1);
      }

      totalLength += tokens.length;
      this.docs.push({
        diff,
        termFreqs,
        length: tokens.length,
        normalizedNumber: diff.circular_number.toLowerCase(),
        normalizedId: diff.id.toLowerCase(),
      });
    }

    this.avgDocLength = records.length > 0 ? totalLength / records.length : 1;
  }

  score(query: string, candidates?: Set<string>): Array<{ diff: RuleDiff; score: number }> {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return this.docs
        .filter((d) => !candidates || candidates.has(d.diff.id))
        .map((d) => ({ diff: d.diff, score: 0 }));
    }

    const queryTerms = Array.from(new Set(tokenize(trimmed)));
    const N = Math.max(this.docs.length, 1);
    const results: Array<{ diff: RuleDiff; score: number }> = [];

    for (const doc of this.docs) {
      if (candidates && !candidates.has(doc.diff.id)) continue;

      let bm25 = 0;
      for (const term of queryTerms) {
        const tf = doc.termFreqs.get(term) ?? 0;
        if (tf === 0) continue;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + this.k1 * (1 - this.b + this.b * (doc.length / this.avgDocLength));
        bm25 += idf * ((tf * (this.k1 + 1)) / denom);
      }

      // Exact circular number / ID boost
      if (doc.normalizedNumber === trimmed || doc.normalizedId === trimmed) {
        bm25 += 25;
      } else if (doc.normalizedNumber.includes(trimmed)) {
        bm25 += 8;
      }

      if (bm25 > 0) {
        results.push({ diff: doc.diff, score: Number(bm25.toFixed(4)) });
      }
    }

    return results.sort(
      (a, b) =>
        b.score - a.score ||
        b.diff.date.localeCompare(a.diff.date) ||
        a.diff.id.localeCompare(b.diff.id),
    );
  }
}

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

/** Curated Indian regulatory domain synonyms (expanded at 0.5x weight so exact terms always win). */
const DOMAIN_SYNONYMS: Record<string, string[]> = {
  nbfc: ["non-banking", "financial", "companies"],
  mfi: ["microfinance", "nbcf-mfi"],
  gst: ["goods", "services", "tax", "gstr-2b", "ims", "itc", "cbic"],
  itc: ["input", "tax", "credit", "gst"],
  tds: ["withholding", "deduction", "194a", "194i", "194j", "traces", "cbdt"],
  withholding: ["tds", "deduction", "tax"],
  epf: ["provident", "fund", "epfo", "uan", "kyc"],
  pf: ["provident", "fund", "epfo", "uan"],
  provident: ["epf", "epfo", "uan"],
  uan: ["epfo", "aadhaar", "joint", "declaration"],
  demat: ["dematerialisation", "isin", "rta", "pas-6", "nsdl", "cdsl"],
  dematerialisation: ["demat", "isin", "pas-6"],
  cashless: ["hospital", "discharge", "health", "insurance", "tpa", "irdai"],
  insurance: ["irdai", "cashless", "tpa", "health"],
  tpa: ["insurance", "cashless", "irdai"],
  sms: ["otp", "dlt", "pe-tm", "telemarketer", "trai"],
  otp: ["sms", "dlt", "pe-tm", "trai"],
  dlt: ["sms", "pe-tm", "telemarketer", "trai"],
  telecom: ["trai", "tsp", "dlt", "sms"],
  "t+0": ["rolling", "settlement", "equity", "scrip", "sebi"],
  settlement: ["t+0", "clearing", "equity", "sebi"],
  aif: ["venture", "capital", "fund", "sebi", "custodian", "pro-rata", "cscrf"],
  vc: ["aif", "venture", "angel", "fema", "fc-gpr", "cscrf"],
  cscrf: ["cybersecurity", "cyber", "resilience", "vapt", "soc", "cert-in", "sebi", "aif"],
  cybersecurity: ["cscrf", "cyber", "vapt", "soc", "cert-in", "sbom", "sebi"],
  vapt: ["cscrf", "cybersecurity", "vulnerability", "audit", "cert-in", "sebi"],
  "cert-in": ["cscrf", "cybersecurity", "incident", "vapt", "6", "hours"],
  soc: ["cscrf", "market-soc", "cybersecurity", "monitoring", "sebi"],
  "market-soc": ["cscrf", "soc", "cybersecurity", "sebi", "aif"],
  fema: ["fdi", "odi", "fc-gpr", "fc-trs", "fla", "rbi"],
  "fc-gpr": ["fema", "fdi", "allotment", "firms", "rbi"],
  fla: ["fema", "fdi", "odi", "july", "rbi"],
  odi: ["overseas", "investment", "apr", "fema", "rbi"],
  angel: ["aif", "56", "viib", "fundraising", "startup"],
};

/** Strips punctuation/whitespace so "RBI 2025 26 42" and "rbi-2025-26-42" match "RBI/2025-26/42". */
export function normalizeCircularRef(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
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
  compactNumber: string;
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
 * Lightweight, zero-dependency Okapi BM25 index with regulatory field boosting,
 * Indian regulatory synonym expansion, and fuzzy circular number matching.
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
        ...repeatTokens((diff.forms ?? []).join(" "), 4),
        ...repeatTokens(diff.title, 3),
        ...repeatTokens((diff.domains ?? []).join(" "), 3),
        ...repeatTokens(diff.affected_entities.join(" "), 2),
        ...repeatTokens(diff.what_changed, 2),
        ...repeatTokens(diff.regulator, 2),
        ...repeatTokens(diff.penalty_for_non_compliance ?? "", 1),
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
        compactNumber: normalizeCircularRef(diff.circular_number),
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

    const baseTerms = Array.from(new Set(tokenize(trimmed)));
    const weightedQueryTerms = new Map<string, number>();
    for (const term of baseTerms) {
      weightedQueryTerms.set(term, 1.0);
      const synonyms = DOMAIN_SYNONYMS[term];
      if (synonyms) {
        for (const syn of synonyms) {
          if (!weightedQueryTerms.has(syn)) {
            weightedQueryTerms.set(syn, 0.5);
          }
        }
      }
    }

    const compactQuery = normalizeCircularRef(trimmed);
    const N = Math.max(this.docs.length, 1);
    const results: Array<{ diff: RuleDiff; score: number }> = [];

    for (const doc of this.docs) {
      if (candidates && !candidates.has(doc.diff.id)) continue;

      let bm25 = 0;
      for (const [term, termWeight] of weightedQueryTerms.entries()) {
        const tf = doc.termFreqs.get(term) ?? 0;
        if (tf === 0) continue;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + this.k1 * (1 - this.b + this.b * (doc.length / this.avgDocLength));
        bm25 += termWeight * idf * ((tf * (this.k1 + 1)) / denom);
      }

      // Exact & fuzzy circular number / ID boost
      if (
        doc.normalizedNumber === trimmed ||
        doc.normalizedId === trimmed ||
        (compactQuery.length >= 6 && doc.compactNumber === compactQuery)
      ) {
        bm25 += 25;
      } else if (
        doc.normalizedNumber.includes(trimmed) ||
        (compactQuery.length >= 6 && doc.compactNumber.includes(compactQuery))
      ) {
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

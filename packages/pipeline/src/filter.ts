import type { DiscoveredCircular } from "./adapters/types.js";

/**
 * Patterns matching routine administrative, auction, HR, or individual quasi-judicial
 * notices that are NOT general policy/regulatory rule changes.
 * Filtering these before downloading PDFs or running local Ollama saves 50-70% compute
 * and keeps the policy diff index high-signal for CAs and AI agents.
 */
const NOISE_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  {
    reason: "govt_securities_auction",
    regex: /\b(auction of (state|government|treasury)|treasury bills?|cut-?off yield|underwriting commission|ways and means advances|sovereign gold bond redemption|floating rate bond)\b/i,
  },
  {
    reason: "internal_hr_admin",
    regex: /\b(transfer policy|transfer order|posting of|promotion to|recruitment|preparatory work of agt|departmental exam|holiday list|empanelment of|invitation of tender|e-?tender|corrigendum.*tender|citizen charter)\b/i,
  },
  {
    reason: "individual_adjudication_order",
    regex: /\b(appeal\s+no\.?\s*\d+|adjudication order|settlement order in the matter of|recovery certificate|confirmatory order in the matter of|in the matter of m\/s)\b/i,
  },
  {
    reason: "routine_market_data",
    regex: /\b(money market operations|weekly statistical supplement|daily liquidity|reserve money|forex reserves)\b/i,
  },
];

export interface SignalCheckResult {
  keep: boolean;
  reason?: string;
}

export function classifyCircularSignal(circular: Pick<DiscoveredCircular, "title" | "circularNumber" | "sourceUrl">): SignalCheckResult {
  const haystack = `${circular.title} ${circular.circularNumber} ${circular.sourceUrl}`;
  for (const rule of NOISE_PATTERNS) {
    if (rule.regex.test(haystack)) {
      return { keep: false, reason: rule.reason };
    }
  }
  return { keep: true };
}

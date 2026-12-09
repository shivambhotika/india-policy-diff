import type { Regulator, RuleDiff } from "@india-policy-diff/schema";

export const REGULATOR_LABELS: Record<Regulator, string> = {
  RBI: "Banking & RBI",
  CBIC: "GST (CBIC)",
  CBDT: "Income Tax (CBDT)",
  MCA: "Company Law (MCA)",
  SEBI: "Markets (SEBI)",
  EPFO: "PF & Payroll (EPFO)",
  IRDAI: "Insurance (IRDAI)",
  TRAI: "Telecom & SMS (TRAI)",
};

export const VC_AIF_DOMAINS = new Set([
  "vc/aif",
  "vc/angel-fund",
  "fema/fdi",
  "fema/odi",
  "startups/fundraising",
  "corporate/demat",
]);

export const SAAS_EXPORT_DOMAINS = new Set([
  "fema/exports",
  "startups/saas",
  "gst/exports",
  "payments/cross-border",
  "payments/pa-cb",
  "fema/odi",
]);

export function norm(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function compactRef(value: string | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function matchesFinancialYear(dateStr: string, fy: string): boolean {
  if (fy === "ALL") return true;
  if (fy === "OLDER") return dateStr < "2023-04-01";
  const startYear = Number.parseInt(fy.slice(0, 4), 10);
  if (Number.isNaN(startYear)) return true;
  return dateStr >= `${startYear}-04-01` && dateStr <= `${startYear + 1}-03-31`;
}

export function formatWhatsAppAdvisory(item: RuleDiff, isSuperseded: boolean): string {
  const regLabel = REGULATOR_LABELS[item.regulator] ?? item.regulator;
  const firstAction = item.changes[0]?.action_required;
  return [
    `Regulatory Update — ${regLabel}`,
    `Circular: ${item.circular_number} (Effective: ${item.effective_date})`,
    `Status: ${isSuperseded ? "SUPERSEDED — Replaced by newer circular" : "Active"}`,
    `What Changed: ${item.what_changed}`,
    item.penalty_for_non_compliance
      ? `Statutory Penalty: ${item.penalty_for_non_compliance}`
      : "",
    firstAction ? `Action Required: ${firstAction}` : "",
    `Official Govt Circular: ${item.source_url}`,
    `Source: LegalShegal`,
  ]
    .filter(Boolean)
    .join("\n");
}

const CITATION_PATTERNS = [
  /\bRBI\/(?:[A-Z0-9-]+\/)?\d{4}-\d{2}\/\d+\b/gi,
  /\bNo\.\s*FEMA\.[A-Z0-9()./-]+\b/gi,
  /\bSEBI\/HO\/[A-Z0-9/_-]+\/\d+\b/gi,
  /\bIRDAI\/[A-Z0-9/_-]+\/\d{4}(?:-\d{2})?\/\d+\b/gi,
  /\bEPFO\/[A-Z0-9/_-]+\/\d+\b/gi,
  /\b(?:CBDT|CBIC)?\s*Circular\s+No\.?\s*\d+(?:\/\d+)?\/\d{4}(?:-GST)?\b/gi,
  /\bGeneral\s+Circular\s+No\.?\s*\d+\/\d{4}\b/gi,
  /\bNotification\s+No\.?\s*\d+\/\d{4}(?:-Central\s+Tax)?\b/gi,
];

export interface ClientAuditEntry {
  citation: string;
  status: "VERIFIED_ACTIVE" | "VERIFIED_AMENDED" | "VERIFIED_SUPERSEDED" | "NOT_FOUND_IN_INDEX";
  match?: RuleDiff;
  amendedBy: RuleDiff[];
  supersededBy: RuleDiff[];
}

export function auditTextLocally(
  text: string,
  allItems: RuleDiff[],
  supersededSet: Set<string>,
): ClientAuditEntry[] {
  const found = new Map<string, string>();
  for (const regex of CITATION_PATTERNS) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const clean = m[0].replace(/[.,;:)]+$/, "").replace(/\s+/g, " ").trim();
      const key = compactRef(clean);
      if (key.length >= 6 && !found.has(key)) {
        found.set(key, clean);
      }
    }
  }

  return Array.from(found.entries()).map(([key, citation]) => {
    const match = allItems.find((i) => compactRef(i.circular_number) === key);
    const supersededBy = allItems.filter((i) =>
      i.superseded_circulars.some((s) => compactRef(s) === key),
    );
    const amendedBy = allItems.filter((i) =>
      (i.amended_circulars ?? []).some((a) => compactRef(a) === key),
    );
    const isSup =
      supersededBy.length > 0 ||
      supersededSet.has(norm(citation)) ||
      (match ? supersededSet.has(norm(match.circular_number)) : false);

    if (isSup) {
      return { citation, status: "VERIFIED_SUPERSEDED", match, amendedBy, supersededBy };
    }
    if (amendedBy.length > 0) {
      return { citation, status: "VERIFIED_AMENDED", match, amendedBy, supersededBy };
    }
    if (match) {
      return { citation, status: "VERIFIED_ACTIVE", match, amendedBy, supersededBy };
    }
    return { citation, status: "NOT_FOUND_IN_INDEX", amendedBy: [], supersededBy: [] };
  });
}

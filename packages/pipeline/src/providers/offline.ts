import {
  makeCircularId,
  RuleDiffSchema,
  type RuleDiff,
} from "@india-policy-diff/schema";
import type { ExtractionInput, ExtractionProvider } from "./types.js";

function extractHeaderValue(text: string, label: string): string | undefined {
  const regex = new RegExp(`^${label}\\s*:\\s*(.+)$`, "im");
  return text.match(regex)?.[1]?.trim();
}

function splitCsv(value: string | undefined): string[] {
  if (!value || value.toLowerCase() === "none" || value === "-") {
    return [];
  }
  return value
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Deterministic offline extractor for tests, CI, and zero-model local runs.
 * Parses structured key-value headers (used in fixtures) with sensible fallbacks
 * for plain regulatory circular text.
 */
export class OfflineExtractorProvider implements ExtractionProvider {
  readonly name = "offline:deterministic";

  async extract(input: ExtractionInput): Promise<RuleDiff> {
    const text = input.rawText;

    const circularNumber =
      extractHeaderValue(text, "Circular Number") ??
      input.circularNumberHint ??
      `${input.regulator}-CIRCULAR-UNKNOWN`;
    const title =
      extractHeaderValue(text, "Title") ??
      input.titleHint ??
      `${input.regulator} Circular ${circularNumber}`;
    const date =
      extractHeaderValue(text, "Date") ??
      input.dateHint ??
      new Date().toISOString().slice(0, 10);
    const effectiveDate = extractHeaderValue(text, "Effective Date") ?? date;
    const fallbackSummary = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 20 && !line.includes(":"))
      .slice(0, 2)
      .join(" ")
      .slice(0, 400);
    const whatChanged =
      extractHeaderValue(text, "What Changed") ??
      (fallbackSummary ||
        `Policy update published under ${input.regulator} circular ${circularNumber}.`);

    const superseded = splitCsv(extractHeaderValue(text, "Superseded Circulars"));
    const amended = splitCsv(extractHeaderValue(text, "Amended Circulars"));
    const affectedEntities = splitCsv(extractHeaderValue(text, "Affected Entities"));
    const domains = splitCsv(extractHeaderValue(text, "Domains")).map((d) => d.toLowerCase());
    const forms = splitCsv(extractHeaderValue(text, "Forms"));
    const penalty = extractHeaderValue(text, "Penalty");
    const reviewStatusRaw = extractHeaderValue(text, "Review Status");
    const reviewStatus =
      reviewStatusRaw === "community_verified" || reviewStatusRaw === "ai_extracted"
        ? reviewStatusRaw
        : "community_verified";

    // Parse optional lines: "Numeric Change: Metric | Old | New | Unit | Section"
    const numericChanges = [...text.matchAll(/^Numeric Change\s*:\s*(.+)$/gim)]
      .map((m) => (m[1] ?? "").split("|").map((p) => p.trim()))
      .filter((parts) => parts.length >= 4 && parts[0] && parts[1] && parts[2] && parts[3])
      .map((parts) => ({
        metric: parts[0]!,
        previous_value: parts[1]!,
        new_value: parts[2]!,
        unit: parts[3]!,
        ...(parts[4] ? { section_ref: parts[4] } : {}),
        effective_date: effectiveDate,
      }));

    const clause = extractHeaderValue(text, "Clause") ?? "Primary Regulatory Directive";
    const previousRule =
      extractHeaderValue(text, "Previous Rule") ??
      "Prior regulatory requirement under existing framework.";
    const newRule = extractHeaderValue(text, "New Rule") ?? whatChanged;
    const impact =
      extractHeaderValue(text, "Impact") ??
      "Regulated entities must update compliance workflows before the effective date.";
    const actionRequired = extractHeaderValue(text, "Action Required");
    const notes = extractHeaderValue(text, "Notes");

    return RuleDiffSchema.parse({
      id: makeCircularId(input.regulator, circularNumber, date),
      regulator: input.regulator,
      circular_number: circularNumber,
      title,
      date,
      effective_date: effectiveDate,
      what_changed: whatChanged,
      superseded_circulars: superseded,
      ...(amended.length > 0 ? { amended_circulars: amended } : {}),
      affected_entities:
        affectedEntities.length > 0 ? affectedEntities : [`${input.regulator}-regulated entities`],
      source_url: input.sourceUrl,
      sha256: input.sha256,
      ocr_confidence: input.ocrConfidence,
      extracted_at: new Date().toISOString(),
      extractor: this.name,
      changes: [
        {
          clause,
          previous_rule: previousRule,
          new_rule: newRule,
          impact,
          ...(actionRequired ? { action_required: actionRequired } : {}),
        },
      ],
      ...(numericChanges.length > 0 ? { numeric_changes: numericChanges } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(forms.length > 0 ? { forms } : {}),
      ...(penalty ? { penalty_for_non_compliance: penalty } : {}),
      review_status: reviewStatus,
      ...(notes ? { notes } : {}),
    });
  }
}

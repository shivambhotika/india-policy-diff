import { z } from "zod";

export const REGULATORS = [
  "RBI",
  "EPFO",
  "CBDT",
  "SEBI",
  "IRDAI",
  "MCA",
  "CBIC",
  "TRAI",
] as const;
export const RegulatorSchema = z.enum(REGULATORS);
export type Regulator = z.infer<typeof RegulatorSchema>;

export const OCR_CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export const OcrConfidenceSchema = z.enum(OCR_CONFIDENCE_LEVELS);
export type OcrConfidence = z.infer<typeof OcrConfidenceSchema>;

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, "Date must be a valid calendar date");

export const Sha256Schema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "sha256 must be a 64-character lowercase hex digest");

export const ProvenanceCoreSchema = z.object({
  id: z.string().min(3).max(160).regex(/^[a-z0-9-]+$/, "id must be a lowercase slug"),
  regulator: RegulatorSchema,
  circular_number: z.string().min(1).max(160),
  date: IsoDateSchema,
  effective_date: IsoDateSchema,
  what_changed: z.string().min(10),
  superseded_circulars: z.array(z.string().min(1)),
  affected_entities: z.array(z.string().min(1)).min(1),
  source_url: z.string().url(),
  sha256: Sha256Schema,
  ocr_confidence: OcrConfidenceSchema,
});

export const CircularRecordSchema = ProvenanceCoreSchema.extend({
  title: z.string().min(3).max(300),
  extracted_at: z.string().datetime().optional(),
  extractor: z.string().min(1).max(120).optional(),
});

export type CircularRecord = z.infer<typeof CircularRecordSchema>;

export const RuleChangeClauseSchema = z.object({
  clause: z.string().min(1),
  previous_rule: z.string().min(1),
  new_rule: z.string().min(1),
  impact: z.string().min(1),
  action_required: z.string().optional(),
});

export type RuleChangeClause = z.infer<typeof RuleChangeClauseSchema>;

export const NumericChangeSchema = z.object({
  metric: z.string().min(1),
  previous_value: z.string().min(1),
  new_value: z.string().min(1),
  unit: z.string().min(1),
  section_ref: z.string().optional(),
  effective_date: IsoDateSchema.optional(),
});

export type NumericChange = z.infer<typeof NumericChangeSchema>;

export const REVIEW_STATUSES = ["ai_extracted", "community_verified"] as const;
export const ReviewStatusSchema = z.enum(REVIEW_STATUSES);
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;

export const RuleDiffSchema = CircularRecordSchema.extend({
  changes: z.array(RuleChangeClauseSchema).min(1),
  /** Circulars partially amended (without full supersession) by this circular. */
  amended_circulars: z.array(z.string().min(1)).optional(),
  /** Structured numeric thresholds, limits, rates, or timelines changed by this circular. */
  numeric_changes: z.array(NumericChangeSchema).optional(),
  /** Machine-readable technical/compliance domains (e.g. "lending/nbfc", "gst/einvoice", "sms/dlt"). */
  domains: z.array(z.string().min(2)).optional(),
  /** Statutory filing forms referenced (e.g. ["FC-GPR", "FLA", "INC-20A", "MSME-1"]). */
  forms: z.array(z.string().min(1)).optional(),
  /** Statutory penalty, late fee, or disallowance consequence for non-compliance. */
  penalty_for_non_compliance: z.string().min(3).optional(),
  /** Trust tier distinguishing unreviewed AI extraction from community/CA verification. */
  review_status: ReviewStatusSchema.optional(),
  notes: z.string().optional(),
});

export type RuleDiff = z.infer<typeof RuleDiffSchema>;

export const ManifestEntrySchema = z.object({
  id: z.string().min(3),
  regulator: RegulatorSchema,
  circular_number: z.string().min(1),
  date: IsoDateSchema,
  source_url: z.string().url(),
  sha256: Sha256Schema,
  ocr_confidence: OcrConfidenceSchema,
  diff_json_path: z.string().min(1),
  diff_md_path: z.string().min(1),
  processed_at: z.string().datetime(),
});

export type ManifestEntry = z.infer<typeof ManifestEntrySchema>;

export const ManifestSchema = z.object({
  version: z.literal(1),
  updated_at: z.string().datetime(),
  entries: z.array(ManifestEntrySchema),
});

export type Manifest = z.infer<typeof ManifestSchema>;

export function makeCircularId(
  regulator: Regulator,
  circularNumber: string,
  date: string,
): string {
  const slug = circularNumber
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${regulator.toLowerCase()}-${date}-${slug || "circular"}`;
}

export function parseCircularRecord(input: unknown): CircularRecord {
  return CircularRecordSchema.parse(input);
}

export function parseRuleDiff(input: unknown): RuleDiff {
  return RuleDiffSchema.parse(input);
}

export function parseManifest(input: unknown): Manifest {
  return ManifestSchema.parse(input);
}

export function renderRuleDiffMarkdown(diff: RuleDiff): string {
  const superseded =
    diff.superseded_circulars.length > 0
      ? diff.superseded_circulars.map((c) => `- \`${c}\``).join("\n")
      : "- None";

  const entities = diff.affected_entities.map((e) => `- ${e}`).join("\n");

  const changes = diff.changes
    .map(
      (change, index) =>
        `### ${index + 1}. ${change.clause}\n` +
        `- **Previous rule:** ${change.previous_rule}\n` +
        `- **New rule:** ${change.new_rule}\n` +
        `- **Impact:** ${change.impact}` +
        (change.action_required ? `\n- **Action required:** ${change.action_required}` : ""),
    )
    .join("\n\n");

  const numericSection =
    diff.numeric_changes && diff.numeric_changes.length > 0
      ? [
          "",
          "## Numeric Threshold & Limit Changes",
          "",
          "| Metric | Previous | New | Unit | Section | Effective |",
          "| --- | --- | --- | --- | --- | --- |",
          ...diff.numeric_changes.map(
            (n) =>
              `| ${n.metric} | ${n.previous_value} | ${n.new_value} | ${n.unit} | ${n.section_ref ?? "-"} | ${n.effective_date ?? diff.effective_date} |`,
          ),
        ]
      : [];

  const amendedSection =
    diff.amended_circulars && diff.amended_circulars.length > 0
      ? [
          "",
          "## Partially Amended Circulars",
          "",
          ...diff.amended_circulars.map((c) => `- \`${c}\``),
        ]
      : [];

  return [
    `# ${diff.title}`,
    "",
    `| Field | Value |`,
    `| --- | --- |`,
    `| **ID** | \`${diff.id}\` |`,
    `| **Regulator** | ${diff.regulator} |`,
    `| **Circular Number** | \`${diff.circular_number}\` |`,
    `| **Date** | ${diff.date} |`,
    `| **Effective Date** | ${diff.effective_date} |`,
    `| **OCR Confidence** | \`${diff.ocr_confidence}\` |`,
    `| **SHA-256** | \`${diff.sha256}\` |`,
    `| **Source URL** | ${diff.source_url} |`,
    ...(diff.domains && diff.domains.length > 0
      ? [`| **Domains** | ${diff.domains.map((d) => `\`${d}\``).join(", ")} |`]
      : []),
    ...(diff.forms && diff.forms.length > 0
      ? [`| **Forms** | ${diff.forms.map((f) => `\`${f}\``).join(", ")} |`]
      : []),
    ...(diff.review_status ? [`| **Review Status** | \`${diff.review_status}\` |`] : []),
    "",
    "## What Changed",
    "",
    diff.what_changed,
    ...(diff.penalty_for_non_compliance
      ? ["", "## Statutory Penalty / Non-Compliance Consequence", "", diff.penalty_for_non_compliance]
      : []),
    "",
    "## Detailed Rule Diff",
    "",
    changes,
    ...numericSection,
    "",
    "## Affected Entities",
    "",
    entities,
    "",
    "## Superseded Circulars",
    "",
    superseded,
    ...amendedSection,
    ...(diff.notes ? ["", "## Notes", "", diff.notes] : []),
    "",
  ].join("\n");
}

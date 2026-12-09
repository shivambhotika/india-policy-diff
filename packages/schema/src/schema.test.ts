import { describe, expect, it } from "vitest";
import {
  CircularRecordSchema,
  ManifestSchema,
  makeCircularId,
  renderRuleDiffMarkdown,
  RuleDiffSchema,
} from "./index.js";

const VALID_SHA256 = "a".repeat(64);

const validCircular = {
  id: "rbi-2025-02-25-rbi-2025-26-42",
  regulator: "RBI" as const,
  circular_number: "RBI/2025-26/42",
  title: "Revised Risk Weights on Bank Exposures to NBFCs",
  date: "2025-02-25",
  effective_date: "2025-04-01",
  what_changed: "Restored external-rating-based risk weights for Scheduled Commercial Bank exposures to NBFCs.",
  superseded_circulars: ["RBI/2024-25/18"],
  affected_entities: ["Scheduled Commercial Banks", "NBFCs"],
  source_url: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12792",
  sha256: VALID_SHA256,
  ocr_confidence: "high" as const,
};

const validRuleDiff = {
  ...validCircular,
  changes: [
    {
      clause: "Paragraph 3",
      previous_rule: "25% add-on on bank exposures to NBFCs.",
      new_rule: "Add-on withdrawn; external rating weights restored.",
      impact: "Lower capital requirement for banks lending to NBFCs.",
      action_required: "Update Q1 FY26 CRAR reporting.",
    },
  ],
};

describe("@india-policy-diff/schema", () => {
  it("validates a complete CircularRecord and RuleDiff", () => {
    expect(CircularRecordSchema.parse(validCircular).id).toBe(validCircular.id);
    expect(RuleDiffSchema.parse(validRuleDiff).changes).toHaveLength(1);
  });

  it("rejects missing required provenance fields", () => {
    const { sha256: _removed, ...withoutSha } = validCircular;
    expect(() => CircularRecordSchema.parse(withoutSha)).toThrow();

    const { source_url: _removedUrl, ...withoutUrl } = validRuleDiff;
    expect(() => RuleDiffSchema.parse(withoutUrl)).toThrow();
  });

  it("rejects invalid sha256, ocr_confidence, and calendar dates", () => {
    expect(() =>
      CircularRecordSchema.parse({ ...validCircular, sha256: "not-a-sha" }),
    ).toThrow();

    expect(() =>
      CircularRecordSchema.parse({ ...validCircular, ocr_confidence: "certain" }),
    ).toThrow();

    expect(() =>
      CircularRecordSchema.parse({ ...validCircular, date: "2025-02-30" }),
    ).toThrow();
  });

  it("validates Manifest schema", () => {
    const manifest = ManifestSchema.parse({
      version: 1,
      updated_at: "2025-02-25T10:00:00.000Z",
      entries: [
        {
          id: validCircular.id,
          regulator: "RBI",
          circular_number: validCircular.circular_number,
          date: validCircular.date,
          source_url: validCircular.source_url,
          sha256: VALID_SHA256,
          ocr_confidence: "high",
          diff_json_path: "diffs/rbi/rbi-2025-02-25-rbi-2025-26-42.json",
          diff_md_path: "diffs/rbi/rbi-2025-02-25-rbi-2025-26-42.md",
          processed_at: "2025-02-25T10:00:00.000Z",
        },
      ],
    });
    expect(manifest.entries).toHaveLength(1);
  });

  it("generates deterministic lowercase slugs and renders Markdown", () => {
    expect(makeCircularId("SEBI", "SEBI/HO/MRD/TPD/CIR/P/2025/29", "2025-01-31")).toBe(
      "sebi-2025-01-31-sebi-ho-mrd-tpd-cir-p-2025-29",
    );

    const md = renderRuleDiffMarkdown(RuleDiffSchema.parse(validRuleDiff));
    expect(md).toContain("# Revised Risk Weights on Bank Exposures to NBFCs");
    expect(md).toContain(`\`${VALID_SHA256}\``);
    expect(md).toContain("`RBI/2024-25/18`");
  });
});

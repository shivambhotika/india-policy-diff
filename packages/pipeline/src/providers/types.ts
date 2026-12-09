import type { OcrConfidence, Regulator, RuleDiff } from "@india-policy-diff/schema";

export interface ExtractionInput {
  regulator: Regulator;
  circularNumberHint?: string;
  titleHint?: string;
  dateHint?: string;
  sourceUrl: string;
  sha256: string;
  ocrConfidence: OcrConfidence;
  rawText: string;
}

export interface ExtractionProvider {
  readonly name: string;
  extract(input: ExtractionInput): Promise<RuleDiff>;
}

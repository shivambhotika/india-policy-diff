import {
  makeCircularId,
  RuleDiffSchema,
  type RuleDiff,
} from "@india-policy-diff/schema";
import type { ExtractionInput, ExtractionProvider } from "./types.js";

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Number of automatic Zod/JSON repair retries on invalid model output. Default: 1. */
  maxRepairRetries?: number;
  fetchImpl?: typeof globalThis.fetch;
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

/**
 * Zero-disk-usage provider calling the free-tier Gemini REST API with native fetch,
 * structured JSON output, and automatic Zod validation repair retry.
 */
export class GeminiProvider implements ExtractionProvider {
  readonly name: string;
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRepairRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: GeminiProviderOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? "";
    if (!this.apiKey) {
      throw new Error(
        "GEMINI_API_KEY is required for GeminiProvider. Set GEMINI_API_KEY in your environment.",
      );
    }
    this.model = options.model ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
    this.baseUrl = (
      options.baseUrl ??
      "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.maxRepairRetries = options.maxRepairRetries ?? 1;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.name = `gemini:${this.model}`;
  }

  private buildPrompt(input: ExtractionInput): string {
    const truncatedText = input.rawText.slice(0, 24_000);
    return [
      "You are a strict Indian regulatory compliance parser.",
      "Extract a single JSON object matching this exact schema (no markdown fences, no commentary):",
      "{",
      '  "title": string,',
      '  "circular_number": string,',
      '  "date": "YYYY-MM-DD",',
      '  "effective_date": "YYYY-MM-DD",',
      '  "what_changed": string (concise plain-English summary of policy change, >= 10 chars),',
      '  "superseded_circulars": string[] (exact circular numbers fully superseded, or []),',
      '  "amended_circulars"?: string[] (exact circular numbers partially amended without full supersession),',
      '  "affected_entities": string[] (non-empty array, e.g. ["Scheduled Commercial Banks", "NBFCs"]),',
      '  "changes": [{ "clause": string, "previous_rule": string, "new_rule": string, "impact": string, "action_required"?: string }],',
      '  "numeric_changes"?: [{ "metric": string, "previous_value": string, "new_value": string, "unit": string, "section_ref"?: string, "effective_date"?: "YYYY-MM-DD" }],',
      '  "domains"?: string[] (machine-readable tags like ["lending/nbfc", "kyc/v-cip", "gst/einvoice"]),',
      '  "notes"?: string',
      "}",
      "",
      `Regulator: ${input.regulator}`,
      input.circularNumberHint ? `Circular Number Hint: ${input.circularNumberHint}` : "",
      input.titleHint ? `Title Hint: ${input.titleHint}` : "",
      input.dateHint ? `Date Hint: ${input.dateHint}` : "",
      `Source URL: ${input.sourceUrl}`,
      "",
      "Circular Text:",
      truncatedText,
    ]
      .filter(Boolean)
      .join("\n");
  }

  private buildRepairPrompt(
    input: ExtractionInput,
    previousOutput: string,
    validationError: string,
  ): string {
    return [
      "Your previous JSON output failed strict schema validation.",
      `Validation Error: ${validationError}`,
      "",
      "Previous Output:",
      previousOutput.slice(0, 4000),
      "",
      "Return ONLY a valid corrected JSON object matching the required schema.",
      `Context: regulator=${input.regulator}, circular_number=${input.circularNumberHint ?? "from text"}, date=${input.dateHint ?? "YYYY-MM-DD"}.`,
    ].join("\n");
  }

  private async callGemini(prompt: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      });

      const payload = (await response.json()) as GeminiGenerateResponse;
      if (!response.ok) {
        throw new Error(
          `Gemini API request failed (${response.status}): ${payload.error?.message ?? response.statusText}`,
        );
      }

      const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        throw new Error("Gemini API returned an empty candidate response");
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  private parseAndValidate(
    rawJson: string,
    input: ExtractionInput,
  ): { ok: true; data: RuleDiff } | { ok: false; error: string } {
    let parsed: Record<string, unknown>;
    try {
      const cleaned = rawJson
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/```$/i, "")
        .trim();
      const candidate = JSON.parse(cleaned);
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        return { ok: false, error: "Response JSON must be an object" };
      }
      parsed = candidate as Record<string, unknown>;
    } catch (error) {
      return {
        ok: false,
        error: `Malformed JSON: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    const circularNumber =
      typeof parsed.circular_number === "string" && parsed.circular_number.trim()
        ? parsed.circular_number.trim()
        : (input.circularNumberHint ?? "UNKNOWN");
    const date =
      typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
        ? parsed.date
        : (input.dateHint ?? new Date().toISOString().slice(0, 10));

    const result = RuleDiffSchema.safeParse({
      ...parsed,
      id: makeCircularId(input.regulator, circularNumber, date),
      regulator: input.regulator,
      circular_number: circularNumber,
      date,
      effective_date:
        typeof parsed.effective_date === "string" && parsed.effective_date.trim()
          ? parsed.effective_date.trim()
          : date,
      source_url: input.sourceUrl,
      sha256: input.sha256,
      ocr_confidence: input.ocrConfidence,
      extracted_at: new Date().toISOString(),
      extractor: this.name,
    });

    if (result.success) {
      return { ok: true, data: result.data };
    }

    const issueSummary = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, error: issueSummary };
  }

  async extract(input: ExtractionInput): Promise<RuleDiff> {
    let rawResponse = await this.callGemini(this.buildPrompt(input));
    let validation = this.parseAndValidate(rawResponse, input);

    for (let retry = 0; !validation.ok && retry < this.maxRepairRetries; retry += 1) {
      const repairPrompt = this.buildRepairPrompt(input, rawResponse, validation.error);
      rawResponse = await this.callGemini(repairPrompt);
      validation = this.parseAndValidate(rawResponse, input);
    }

    if (!validation.ok) {
      throw new Error(
        `Gemini (${this.model}) failed Zod validation after ${this.maxRepairRetries} repair retry(s): ${validation.error}`,
      );
    }

    return validation.data;
  }
}

import {
  makeCircularId,
  RuleDiffSchema,
  type RuleDiff,
} from "@india-policy-diff/schema";
import type { ExtractionInput, ExtractionProvider } from "./types.js";

export interface OllamaProviderOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  /** Number of automatic Zod/JSON repair retries on invalid model output. Default: 1. */
  maxRepairRetries?: number;
  fetchImpl?: typeof globalThis.fetch;
}

interface OllamaGenerateResponse {
  response?: string;
  error?: string;
}

export class OllamaProvider implements ExtractionProvider {
  readonly name: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxRepairRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      process.env.OLLAMA_BASE_URL ??
      "http://localhost:11434"
    ).replace(/\/+$/, "");
    this.model = options.model ?? process.env.OLLAMA_MODEL ?? "qwen2.5:1.5b";
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.maxRepairRetries = options.maxRepairRetries ?? 1;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.name = `ollama:${this.model}`;
  }

  private buildPrompt(input: ExtractionInput): string {
    const truncatedText = input.rawText.slice(0, 6_000);
    return [
      "You are a strict Indian regulatory compliance parser.",
      "Extract a single concise JSON object matching this exact schema (no markdown fences, no commentary, max 2 sentences per string field):",
      "{",
      '  "title": string,',
      '  "circular_number": string,',
      '  "date": "YYYY-MM-DD",',
      '  "effective_date": "YYYY-MM-DD",',
      '  "what_changed": string (concise summary of policy change, at least 10 chars),',
      '  "superseded_circulars": string[] (exact circular numbers fully superseded, or []),',
      '  "amended_circulars"?: string[] (exact circular numbers partially amended without full supersession),',
      '  "affected_entities": string[] (non-empty array, e.g. ["Scheduled Commercial Banks", "NBFCs"]),',
      '  "changes": [{ "clause": string, "previous_rule": string, "new_rule": string, "impact": string, "action_required"?: string }],',
      '  "numeric_changes"?: [{ "metric": string, "previous_value": string, "new_value": string, "unit": string, "section_ref"?: string, "effective_date"?: "YYYY-MM-DD" }],',
      '  "domains"?: string[] (1-3 lowercase "<sector>/<topic>" tags derived ONLY from this circular; do not invent unrelated tags),',
      '  "forms"?: string[] (exact statutory filing form names mentioned, e.g. ["FC-GPR", "PAS-6"]),',
      '  "penalty_for_non_compliance"?: string (statutory penalty, late fee, or disallowance if mentioned),',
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
      "Return ONLY a valid corrected JSON object matching the required schema (no markdown fences, no commentary).",
      `Required context: regulator=${input.regulator}, circular_number=${input.circularNumberHint ?? "from text"}, date=${input.dateHint ?? "YYYY-MM-DD"}.`,
      "Ensure `what_changed` is >= 10 chars, `affected_entities` has >= 1 item, `superseded_circulars` is a string[], and `changes` has >= 1 object with `clause`, `previous_rule`, `new_rule`, and `impact`.",
    ].join("\n");
  }

  private async callOllama(prompt: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          prompt,
          format: "json",
          stream: false,
          options: {
            temperature: 0,
            num_ctx: 4096,
            num_predict: 1400,
          },
        }),
      });

      if (!response.ok) {
        throw new Error(
          `Ollama request failed (${response.status} ${response.statusText}) at ${this.baseUrl}`,
        );
      }

      const payload = (await response.json()) as OllamaGenerateResponse;
      if (payload.error) {
        throw new Error(`Ollama returned error: ${payload.error}`);
      }
      if (!payload.response) {
        throw new Error("Ollama returned an empty response body");
      }

      return payload.response;
    } finally {
      clearTimeout(timer);
    }
  }

  private parseAndValidate(rawJson: string, input: ExtractionInput):
    | { ok: true; data: RuleDiff }
    | { ok: false; error: string } {
    let parsed: Record<string, unknown>;
    try {
      const candidate = JSON.parse(rawJson);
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

    const title =
      typeof parsed.title === "string" && parsed.title.trim().length >= 3
        ? parsed.title.trim()
        : (input.titleHint ?? `${input.regulator} Circular ${circularNumber}`);

    const result = RuleDiffSchema.safeParse({
      ...parsed,
      title,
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
      review_status: "ai_extracted",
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
    let rawResponse = await this.callOllama(this.buildPrompt(input));
    let validation = this.parseAndValidate(rawResponse, input);

    for (let retry = 0; !validation.ok && retry < this.maxRepairRetries; retry += 1) {
      const repairPrompt = this.buildRepairPrompt(input, rawResponse, validation.error);
      rawResponse = await this.callOllama(repairPrompt);
      validation = this.parseAndValidate(rawResponse, input);
    }

    if (!validation.ok) {
      throw new Error(
        `Ollama (${this.model}) failed Zod validation after ${this.maxRepairRetries} repair retry(s): ${validation.error}`,
      );
    }

    return validation.data;
  }
}

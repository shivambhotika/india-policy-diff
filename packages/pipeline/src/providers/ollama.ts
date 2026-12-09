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
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      process.env.OLLAMA_BASE_URL ??
      "http://localhost:11434"
    ).replace(/\/+$/, "");
    this.model = options.model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:2b";
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.name = `ollama:${this.model}`;
  }

  private buildPrompt(input: ExtractionInput): string {
    const truncatedText = input.rawText.slice(0, 12_000);
    return [
      "You are a strict Indian regulatory compliance parser.",
      "Extract a single JSON object matching this exact schema (no markdown fences, no commentary):",
      "{",
      '  "title": string,',
      '  "circular_number": string,',
      '  "date": "YYYY-MM-DD",',
      '  "effective_date": "YYYY-MM-DD",',
      '  "what_changed": string (concise summary of policy change),',
      '  "superseded_circulars": string[] (exact circular numbers superseded, or []),',
      '  "affected_entities": string[] (e.g. ["Scheduled Commercial Banks", "NBFCs"]),',
      '  "changes": [{ "clause": string, "previous_rule": string, "new_rule": string, "impact": string, "action_required"?: string }],',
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

  async extract(input: ExtractionInput): Promise<RuleDiff> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          prompt: this.buildPrompt(input),
          format: "json",
          stream: false,
          options: {
            temperature: 0,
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

      const parsed = JSON.parse(payload.response) as Record<string, unknown>;
      const circularNumber =
        typeof parsed.circular_number === "string" && parsed.circular_number.trim()
          ? parsed.circular_number.trim()
          : (input.circularNumberHint ?? "UNKNOWN");
      const date =
        typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
          ? parsed.date
          : (input.dateHint ?? new Date().toISOString().slice(0, 10));

      return RuleDiffSchema.parse({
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
    } finally {
      clearTimeout(timer);
    }
  }
}

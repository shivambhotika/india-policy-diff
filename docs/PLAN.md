# Project Context, Architecture Plan & Roadmap

## Context & Goals
`india-policy-diff` is a lightweight, open-source TypeScript/Node repository for tracking structured policy diffs of Indian regulatory circulars (**RBI**, **EPFO**, **CBDT**, **SEBI**) with strict provenance and a local MCP server.

### Core Constraints
- **Minimal Disk Footprint on Mac**: Never commit PDFs or heavy binaries to Git. Process PDFs inside ephemeral `/tmp/india-policy-diff-*` folders, compute `sha256`, extract text, and delete temp directories immediately in `finally` blocks. Persist only compact JSON + Markdown diffs (`data/diffs/`) and `data/manifest.json`.
- **Zero Paid Infrastructure**: Support local Ollama (`OLLAMA_BASE_URL`, default `http://localhost:11434`, configurable model like `qwen3.5:2b` or `llama3.2:3b`) plus a deterministic offline/fixture extractor for CI and tests.
- **Community-Friendly**: Low-friction GitHub issue forms (`missed-circular.yml`, `rule-correction.yml`), `CONTRIBUTING.md`, and 25-line regulator adapter extensions.

---

## Completed Foundation (v0.1.0)
- [x] `pnpm` monorepo with strict ESM TypeScript (`packages/schema`, `packages/pipeline`, `packages/mcp-server`).
- [x] Strict Zod provenance schema (`CircularRecord`, `RuleDiff`, `Manifest`) with `ocr_confidence` (`high | medium | low`), `sha256`, `superseded_circulars`, `affected_entities`, and Markdown renderer.
- [x] Ephemeral `/tmp` PDF/text processor (`unpdf`) with guaranteed cleanup and `sha256` deduplication.
- [x] Provider-agnostic extraction (`OllamaProvider` + `OfflineExtractorProvider`).
- [x] Polite rate-limited adapters for `RBI`, `EPFO`, `CBDT`, and `SEBI` with offline fixture replay.
- [x] Stdio MCP server (`@modelcontextprotocol/server`) with `search_circulars`, `get_circular_diff`, `list_recent_changes`, and `check_rule_supersession`.
- [x] Seed diff dataset in `data/` (including transitive RBI supersession chain) and 14 unit tests passing in Vitest.

---

## Planned Next Milestones

### Milestone 1: Live Portal Scraping & Verification
- Harden live HTML/RSS parsers against real portal markup for `RBI`, `EPFO`, `CBDT`, and `SEBI` (handling pagination, date parsing, and PDF redirects).
- Add live smoke-test script (`--dry-run --limit=2`) and parser snapshot tests from real portal HTML snippets.

### Milestone 2: Extraction Quality & Local Ollama Benchmarks
- Benchmark JSON extraction accuracy and latency across `qwen3.5:2b`, `llama3.2:3b`, and `gemma3:4b` on real Indian regulatory PDFs.
- Add retry/repair loop when local LLM output fails Zod validation, and flag low-confidence OCR PDFs for community review.

### Milestone 3: Incremental Scheduled Sync & CI Automation
- Add scheduled GitHub Actions workflow (or local cron/launchd recipe) for polite incremental syncs that open PRs with new diffs.
- Add automated PR validation checking that every modified `data/diffs/**/*.json` passes `RuleDiffSchema` and matches `data/manifest.json`.

### Milestone 4: Expanded Regulator Coverage & MCP Enhancements
- Add community-contributed adapters for `IRDAI`, `MCA`, `GST Council / CBIC`, and `TRAI`.
- Add MCP resources (`policy://manifest`, `policy://diff/{id}`) and optional semantic/BM25 ranking for `search_circulars`.

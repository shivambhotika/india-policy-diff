# Project Context, Architecture Plan & Roadmap

## Context & Goals
`india-policy-diff` is a lightweight, open-source TypeScript/Node repository for tracking structured policy diffs of Indian regulatory circulars (**RBI**, **EPFO**, **CBDT**, **SEBI**, **IRDAI**, **MCA**, **CBIC**, **TRAI**) with strict provenance and a local MCP server.

### Core Constraints
- **Minimal Disk Footprint on Mac**: Never commit PDFs or heavy binaries to Git. Process PDFs inside ephemeral `/tmp/india-policy-diff-*` folders, compute `sha256`, extract text, and delete temp directories immediately in `finally` blocks. Persist only compact JSON + Markdown diffs (`data/diffs/`) and `data/manifest.json`.
- **Zero Paid Infrastructure**: Support local Ollama (`OLLAMA_BASE_URL`, default `http://localhost:11434`, configurable model like `qwen3.5:2b` or `llama3.2:3b`) with automatic Zod repair retry, plus a deterministic offline/fixture extractor for CI and tests.
- **Community-Friendly**: Low-friction GitHub issue forms (`missed-circular.yml`, `rule-correction.yml`), `CONTRIBUTING.md`, automated `pnpm validate:data` PR checks, and 25-line regulator adapter extensions.

---

## Completed Milestones (M0 – M4)

### M0: Core Foundation (v0.1.0)
- [x] `pnpm` monorepo with strict ESM TypeScript (`packages/schema`, `packages/pipeline`, `packages/mcp-server`).
- [x] Strict Zod provenance schema (`CircularRecord`, `RuleDiff`, `Manifest`) with `ocr_confidence`, `sha256`, `superseded_circulars`, `affected_entities`, and Markdown renderer.
- [x] Ephemeral `/tmp` PDF/text processor (`unpdf`) with guaranteed cleanup and `sha256` deduplication.

### M1: Live Portal Scraping & Verification
- [x] Hardened live parsers for `RBI` (RSS), `SEBI` (table HTML + RSS doubled-host fix + iframe PDF embed), `EPFO` (`/circulars/` CDN + `DDMMYYYY` date inference), and `CBDT` (table HTML + Akamai 403 diagnostic).
- [x] Added `--dry-run` smoke-test mode (`pnpm sync:dry-run`) and portal HTML/RSS snapshot tests.

### M2: Local Ollama Extraction & OCR Quality
- [x] Added automatic Zod/JSON validation repair retry loop in `OllamaProvider`.
- [x] Upgraded `assessOcrQuality()` to detect scanned image-only PDFs, `(cid:*)` font glyph corruption, and surface `lowConfidenceIds` + `ocrWarnings`.

### M3: Incremental Sync & CI Automation
- [x] Added `pnpm validate:data` integrity check (zero binaries, schema validation, manifest consistency) wired into `.github/workflows/ci.yml`.
- [x] Added weekly scheduled discovery in `.github/workflows/weekly-sync.yml` (Mondays 03:00 UTC / 08:30 IST) and macOS `launchd` recipe in `scripts/macos/`.
- [x] Added fast pre-download `source_url` deduplication (bypassable via `--force`) to cut weekly sync network & CPU latency.

### M4: Expanded Regulators & MCP Enhancements
- [x] Added adapters, offline fixtures, and seed diffs for `IRDAI`, `MCA`, `CBIC` (GST), and `TRAI` (8 regulators total).
- [x] Added MCP resources (`policy://manifest`, `policy://diff/{id}`) and zero-dependency field-weighted **BM25** search ranking.
- [x] Added `manifest.json` `mtimeMs`-invalidated in-memory caching in `PolicyDiffStore` and surfaced `is_superseded` + `resource_uri` directly in `search_circulars` results.

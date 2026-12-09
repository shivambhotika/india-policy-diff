# india-policy-diff

A lightweight, open-source TypeScript/Node repository that tracks structured policy diffs for Indian regulatory circulars (**RBI**, **EPFO**, **CBDT**, **SEBI**, **IRDAI**, **MCA**, **CBIC**, **TRAI**) with strict provenance validation and a local **Model Context Protocol (MCP)** server.

## Why This Architecture?
- **Minimal Disk Usage on Mac**: Binary PDFs are never committed to Git. Documents are processed inside ephemeral `/tmp/india-policy-diff-*` directories, hashed (`sha256`), converted to text, and immediately deleted in `finally` blocks. Only compact JSON + Markdown diffs (`data/diffs/`) and a tiny deduplication manifest (`data/manifest.json`) are stored.
- **Zero Paid Infrastructure**: Uses a local **Ollama** server (`OLLAMA_BASE_URL`, default `http://localhost:11434`, configurable `OLLAMA_MODEL` like `qwen3.5:2b` or `llama3.2:3b`) for free structured JSON extraction, plus a deterministic **offline/fixture mode** for tests and CI.
- **Strict Provenance (`@india-policy-diff/schema`)**: Every `CircularRecord` and `RuleDiff` is validated with Zod, requiring `id`, `regulator`, `circular_number`, `date`, `effective_date`, `what_changed`, `superseded_circulars`, `affected_entities`, `source_url`, `sha256`, and `ocr_confidence` (`high` | `medium` | `low`).
- **Ready-to-Use MCP Server (`@india-policy-diff/mcp-server`)**: Built with `@modelcontextprotocol/server` over `stdio` transport so any MCP-compatible AI assistant can query Indian regulatory changes locally.

## Packages

| Package | Purpose |
| --- | --- |
| `packages/schema` | Zod schemas (`CircularRecord`, `RuleDiff`, `Manifest`) and Markdown diff renderer |
| `packages/pipeline` | Ephemeral `/tmp` PDF processor with scanned-PDF OCR detection, `OllamaProvider` (with Zod repair retry) + `OfflineExtractorProvider`, polite rate-limited adapters (`RBI`, `EPFO`, `CBDT`, `SEBI`, `IRDAI`, `MCA`, `CBIC`, `TRAI`), pre-download URL + `sha256` deduplication, and `validate:data` |
| `packages/mcp-server` | Stdio MCP server with in-memory cached BM25 search, MCP resources (`policy://manifest`, `policy://diff/{id}`), and 4 tools (`search_circulars`, `get_circular_diff`, `list_recent_changes`, `check_rule_supersession`) |

## Quickstart

```bash
pnpm install
pnpm typecheck
pnpm test
```

### Sync Circulars
- **Offline fixture replay (no network or Ollama required):**
  ```bash
  pnpm sync:offline
  ```
- **Live dry-run smoke test (discovers + hashes in `/tmp`, writes nothing, skips LLM):**
  ```bash
  pnpm sync:dry-run
  ```
- **Live sync with local Ollama (with automatic Zod repair retry):**
  ```bash
  OLLAMA_BASE_URL=http://localhost:11434 OLLAMA_MODEL=qwen3.5:2b pnpm sync -- --regulator=rbi,sebi,epfo --limit=5
  ```
- **Ingest a single circular URL or local PDF (15-second community PR workflow, including WAF-blocked portals like CBDT):**
  ```bash
  pnpm ingest-url -- --regulator=cbdt --url=https://incometaxindia.gov.in/.../circular.pdf --file=/tmp/circular.pdf
  ```
- **Build public static Web Explorer + JSON API + Sector RSS + `llms.txt` (`dist-site/`, deployed via GitHub Pages):**
  ```bash
  pnpm build:site
  ```
- **Zero-clone remote MCP mode (reads from GitHub Pages static API instead of a local clone):**
  ```bash
  REMOTE_API_URL=https://shivambhotika.github.io/india-policy-diff pnpm mcp
  ```
- **Validate all `data/` records & `manifest.json` integrity:**
  ```bash
  pnpm validate:data
  ```
- **Makefile shortcuts:**
  ```bash
  make test
  make validate-data
  make sync-offline
  make sync-dry-run
  make mcp
  ```

### Recommended Local Ollama Models (Apple Silicon / Low RAM)
| Model | Approx. RAM | Best For |
| --- | --- | --- |
| `qwen3.5:2b` (default) | ~2 GB | Fast weekly syncs on 8–16 GB Macs |
| `llama3.2:3b` | ~2.5 GB | Clean structured JSON extraction on longer RBI/SEBI circulars |
| `gemma3:4b` | ~3.5 GB | Complex multi-clause legal diffs |

`OllamaProvider` automatically retries once with a targeted Zod repair prompt if a small local model returns malformed JSON or omits a required provenance field.

### Weekly Sync Automation
- **GitHub Actions (`.github/workflows/weekly-sync.yml`)**: Runs every **Monday at 03:00 UTC (08:30 IST)** to validate `data/` and run a polite live `--dry-run` discovery report (zero paid infra, zero PDFs committed).
- **Local macOS `launchd` (with Ollama)**:
  ```bash
  chmod +x scripts/macos/weekly-sync.sh
  cp scripts/macos/com.india-policy-diff.weekly-sync.plist ~/Library/LaunchAgents/
  launchctl load ~/Library/LaunchAgents/com.india-policy-diff.weekly-sync.plist
  ```
  Runs every Monday at 09:00 local time and logs to `/tmp/india-policy-diff-weekly.log`.

## Running the MCP Server

```bash
pnpm mcp
```

Example MCP client configuration (`stdio`):

```json
{
  "mcpServers": {
    "india-policy-diff": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/india-policy-diff", "mcp"],
      "env": {
        "DATA_DIR": "/path/to/india-policy-diff/data"
      }
    }
  }
}
```

### Available MCP Tools
1. `search_circulars` — field-weighted **BM25-ranked** search with Indian regulatory synonym expansion and fuzzy circular number matching across all 8 regulators (returns relevance `score`, `is_superseded`, and `resource_uri` in a single call).
2. `get_circular_diff` — fetch the full validated `RuleDiff` (and optional Markdown summary) by `id`, exact `circular_number`, or normalized circular reference.
3. `list_recent_changes` — list recent policy diffs sorted by `date` or `effective_date`.
4. `check_rule_supersession` — trace forward (`superseded_by`) and backward (`supersedes`) supersession chains across `data/`.
5. `get_compliance_checklist` — return active (non-superseded by default) `action_required` obligations and upcoming `effective_date`s filtered by entity, regulator, or `since_date`.
6. `verify_citation` — anti-hallucination guardrail returning `VERIFIED_ACTIVE`, `VERIFIED_SUPERSEDED`, `VERIFIED_AMENDED`, or `NOT_FOUND_IN_INDEX`.
7. `get_rule_timeline` — reconstruct chronological rule evolution and structured `numeric_changes` as of any date (`as_of_date`), Indian Financial Year (`fy`), or Assessment Year (`ay`).
8. `audit_citations` — deterministically extract and verify every Indian circular number in any pasted notice, legal memo, or email in <2ms.

## Disclaimer & Non-Affiliation

`india-policy-diff` is an independent open-source informational tool — **not legal, tax, or financial advice**, and **not affiliated** with RBI, SEBI, CBDT, CBIC, MCA, EPFO, IRDAI, or TRAI. See [DISCLAIMER.md](DISCLAIMER.md) for full provenance, copyright (`Section 52(1)(q)`), zero-tracking privacy, and correction details.

### Available MCP Resources & Prompts
- **Resources:** `policy://manifest` (`application/json`) and `policy://diff/{id}` (`text/markdown`, dynamically listed).
- **Prompts:** `weekly-compliance-brief`, `audit-circular-impact`, and `check-codebase-compliance`.
- **Token Budgeting & Domains:** Pass `detail: "compact"` (or `"full"`) and `domain: "lending/digital"` / `"gst/einvoice"` / `"sms/dlt"` on `search_circulars` and `get_compliance_checklist`.
- **Fast Startup:** After `pnpm build`, `pnpm mcp` launches pre-built `node dist/index.js` directly (~40ms cold start) instead of `tsx`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to submit diff corrections, report missed circulars, or add a new regulator adapter in minutes.

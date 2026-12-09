# Contributing to `india-policy-diff`

`india-policy-diff` is built for **zero paid infrastructure**, **minimal disk usage**, and **low-friction community contributions**. Every diff record is plain JSON + Markdown backed by strict Zod provenance validation.

## Ground Rules (Zero-Binary Git Hygiene)

- **Never commit PDFs, images, or large binary files.** Our `.gitignore` blocks `*.pdf` and temp directories.
- The sync pipeline downloads/reads documents into an ephemeral `/tmp/india-policy-diff-*` directory, computes `sha256`, extracts text, and deletes the temporary folder immediately in a `finally` block.
- Only compact `.json` + `.md` diffs under `data/diffs/` and `data/manifest.json` belong in Git.

---

## Quick Local Setup

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm sync:offline
```

No paid API keys or running LLM are required for tests or offline fixture replay. To test local LLM extraction with Ollama:

```bash
OLLAMA_BASE_URL=http://localhost:11434 OLLAMA_MODEL=qwen3.5:2b pnpm sync -- --regulator=rbi --limit=2
```

---

## 1. Submitting a Diff Correction (5-Minute PR)

1. Locate the record under `data/diffs/<regulator>/<id>.json`.
2. Edit the inaccurate field (`effective_date`, `what_changed`, `superseded_circulars`, `affected_entities`, or `changes`).
3. Update the companion `.md` file (or regenerate it with `renderRuleDiffMarkdown`).
4. Run `pnpm test` to verify the updated JSON passes `@india-policy-diff/schema` validation and MCP queries.
5. Open a PR citing the official circular paragraph/clause.

Prefer not to open a PR? Use the **Rule Diff Correction** or **Missed Circular** GitHub issue templates.

---

## 2. Adding a New Regulator Adapter

Adding a new Indian regulator (e.g., `IRDAI`, `MCA`, `DGFT`, `TRAI`) takes four small steps:

1. **Register the regulator enum** in `packages/schema/src/index.ts`:
   ```ts
   export const REGULATORS = ["RBI", "EPFO", "CBDT", "SEBI", "IRDAI"] as const;
   ```
2. **Create a lightweight adapter** in `packages/pipeline/src/adapters/<regulator>.ts` extending `BaseRegulatorAdapter`:
   ```ts
   import { BaseRegulatorAdapter, extractPdfLinks } from "./base.js";
   import type { DiscoveredCircular } from "./types.js";

   export class IrdaiAdapter extends BaseRegulatorAdapter {
     readonly regulator = "IRDAI" as const;
     readonly displayName = "Insurance Regulatory and Development Authority of India";
     readonly listingUrl = "https://irdai.gov.in/circulars";

     protected parseListingHtml(html: string): DiscoveredCircular[] {
       const today = new Date().toISOString().slice(0, 10);
       return extractPdfLinks(html, this.listingUrl).map((link, idx) => ({
         regulator: this.regulator,
         circularNumber: `IRDAI-${today}-${idx + 1}`,
         title: link.label,
         date: today,
         sourceUrl: link.url,
       }));
     }
   }
   ```
3. **Wire it into `createDefaultAdapters()`** in `packages/pipeline/src/adapters/index.ts`.
4. **Add a tiny plain-text offline fixture** under `fixtures/<regulator>/index.json` + `*.txt` (no PDFs!) and verify with:
   ```bash
   pnpm test
   pnpm sync:offline
   ```

Please keep scraping polite: always use the shared `PoliteRateLimiter` (default 1.5s delay between requests, descriptive `User-Agent`, and exponential backoff).

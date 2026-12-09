import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseManifest,
  parseRuleDiff,
  REGULATORS,
  renderRuleDiffMarkdown,
  type Regulator,
  type RuleDiff,
} from "@india-policy-diff/schema";

const SECTOR_FEEDS: Record<string, { title: string; regulators: Regulator[] }> = {
  fintech: {
    title: "FinTech & Banking (RBI, SEBI, TRAI, IRDAI)",
    regulators: ["RBI", "SEBI", "TRAI", "IRDAI"],
  },
  startups: {
    title: "Indian Startups & Corporates (MCA, CBIC, CBDT, EPFO, RBI)",
    regulators: ["MCA", "CBIC", "CBDT", "EPFO", "RBI"],
  },
  "gst-tax": {
    title: "GST & Direct Tax (CBIC, CBDT)",
    regulators: ["CBIC", "CBDT"],
  },
  "hr-payroll": {
    title: "HR, Payroll & Benefits (EPFO, CBDT)",
    regulators: ["EPFO", "CBDT"],
  },
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeRef(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function renderRssFeed(
  title: string,
  description: string,
  baseUrl: string,
  diffs: RuleDiff[],
): string {
  const rssItems = diffs
    .slice(0, 50)
    .map((diff) => {
      const pubDate = new Date(`${diff.date}T00:00:00.000Z`).toUTCString();
      const diffUrl = `${baseUrl}/api/v1/diffs/${diff.id}.json`;
      const desc = `[${diff.regulator} | ${diff.circular_number} | Effective ${diff.effective_date}] ${diff.what_changed}`;
      return [
        "    <item>",
        `      <title>${escapeXml(`[${diff.regulator}] ${diff.title}`)}</title>`,
        `      <link>${escapeXml(diff.source_url)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(diff.id)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <description>${escapeXml(desc)} (Structured JSON: ${escapeXml(diffUrl)})</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(baseUrl)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
    rssItems,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

function renderLlmsTxt(baseUrl: string, diffs: RuleDiff[], supersededRefs: Set<string>): string {
  const active = diffs.filter(
    (d) =>
      !supersededRefs.has(normalizeRef(d.id)) &&
      !supersededRefs.has(normalizeRef(d.circular_number)),
  );
  const superseded = diffs.filter(
    (d) =>
      supersededRefs.has(normalizeRef(d.id)) ||
      supersededRefs.has(normalizeRef(d.circular_number)),
  );

  return [
    "# india-policy-diff",
    "",
    "> Open-source, provenance-verified policy diffs for Indian regulatory circulars (RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, TRAI).",
    "",
    "## Quick Endpoints",
    `- Full corpus (Markdown): ${baseUrl}/llms-full.txt`,
    `- Latest JSON API: ${baseUrl}/api/v1/latest.json`,
    `- SHA-256 Manifest: ${baseUrl}/api/v1/manifest.json`,
    `- Master RSS Feed: ${baseUrl}/feed.xml`,
    `- Per-regulator JSON: ${REGULATORS.map((r) => `${baseUrl}/api/v1/${r.toLowerCase()}.json`).join(", ")}`,
    `- Sector RSS Feeds: ${Object.keys(SECTOR_FEEDS).map((s) => `${baseUrl}/feeds/${s}.xml`).join(", ")}`,
    "",
    `## Active Tracked Circulars (${active.length})`,
    ...active.map(
      (d) =>
        `- [${d.regulator} ${d.circular_number}](${baseUrl}/api/v1/diffs/${d.id}.json) (effective ${d.effective_date}${d.domains?.length ? `, domains: ${d.domains.join(", ")}` : ""}): ${d.what_changed}`,
    ),
    ...(superseded.length > 0
      ? [
          "",
          `## Superseded Circulars (Historical Reference Only — ${superseded.length})`,
          ...superseded.map(
            (d) =>
              `- [${d.regulator} ${d.circular_number} — SUPERSEDED](${baseUrl}/api/v1/diffs/${d.id}.json) (effective ${d.effective_date}): ${d.title}`,
          ),
        ]
      : []),
    "",
  ].join("\n");
}

function renderLlmsFullTxt(diffs: RuleDiff[], supersededRefs: Set<string>): string {
  const sections = diffs.map((d) => {
    const isSup =
      supersededRefs.has(normalizeRef(d.id)) ||
      supersededRefs.has(normalizeRef(d.circular_number));
    const banner = isSup
      ? "> **STATUS: SUPERSEDED (Historical Reference Only)**\n\n"
      : "> **STATUS: ACTIVE**\n\n";
    return `${banner}${renderRuleDiffMarkdown(d)}`;
  });

  return [
    "# india-policy-diff — Full Active & Historical Regulatory Corpus",
    "",
    `Generated: ${new Date().toISOString()} | Records: ${diffs.length} | Regulators: ${REGULATORS.join(", ")}`,
    "",
    "---",
    "",
    sections.join("\n---\n\n"),
  ].join("\n");
}

function renderInteractiveExplorerHtml(baseUrl: string, totalDiffs: number): string {
  const sectorFeedLinks = Object.entries(SECTOR_FEEDS)
    .map(
      ([slug, cfg]) =>
        `<a class="chip" href="./feeds/${slug}.xml" title="${escapeXml(cfg.title)}">RSS: ${slug}</a>`,
    )
    .join(" ");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>india-policy-diff — Indian Regulatory Policy Diff Explorer</title>
  <link rel="alternate" type="application/rss+xml" title="india-policy-diff RSS" href="./feed.xml" />
  <style>
    :root { --bg: #fafafa; --card: #ffffff; --text: #111827; --muted: #6b7280; --border: #e5e7eb; --accent: #1d4ed8; --danger: #b91c1c; --danger-bg: #fef2f2; --ok: #047857; --ok-bg: #ecfdf5; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); max-width: 980px; margin: 0 auto; padding: 2rem 1.25rem 4rem; line-height: 1.55; }
    header { margin-bottom: 1.5rem; }
    h1 { margin: 0 0 0.35rem; font-size: 1.75rem; letter-spacing: -0.02em; }
    .sub { color: var(--muted); margin: 0 0 1rem; font-size: 0.96rem; }
    .links { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-bottom: 1.25rem; }
    .chip { display: inline-block; font-size: 0.8rem; padding: 0.25rem 0.6rem; border: 1px solid var(--border); border-radius: 999px; background: var(--card); color: var(--text); text-decoration: none; }
    .chip:hover { border-color: var(--accent); color: var(--accent); }
    .controls { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-bottom: 1rem; align-items: center; }
    input[type="search"] { flex: 1 1 260px; padding: 0.6rem 0.85rem; border: 1px solid var(--border); border-radius: 8px; font-size: 0.95rem; background: var(--card); }
    .pills { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .pill { border: 1px solid var(--border); background: var(--card); padding: 0.35rem 0.7rem; border-radius: 999px; font-size: 0.82rem; cursor: pointer; }
    .pill.active { background: var(--text); color: #fff; border-color: var(--text); }
    .meta-bar { font-size: 0.85rem; color: var(--muted); margin-bottom: 0.75rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 1.1rem 1.25rem; margin-bottom: 0.9rem; }
    .card-top { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; margin-bottom: 0.4rem; }
    .badge { font-size: 0.72rem; font-weight: 600; padding: 0.15rem 0.5rem; border-radius: 5px; background: #eff6ff; color: var(--accent); }
    .badge.sup { background: var(--danger-bg); color: var(--danger); }
    .badge.active { background: var(--ok-bg); color: var(--ok); }
    .badge.domain { background: #f3f4f6; color: #374151; font-weight: 500; }
    .card h2 { margin: 0.2rem 0 0.4rem; font-size: 1.08rem; }
    .summary { margin: 0 0 0.65rem; font-size: 0.94rem; }
    .meta { font-size: 0.82rem; color: var(--muted); display: flex; flex-wrap: wrap; gap: 0.9rem; margin-bottom: 0.65rem; }
    details { border-top: 1px solid var(--border); padding-top: 0.6rem; margin-top: 0.5rem; font-size: 0.88rem; }
    summary { cursor: pointer; font-weight: 600; color: var(--accent); }
    table { width: 100%; border-collapse: collapse; margin: 0.6rem 0; font-size: 0.84rem; }
    th, td { text-align: left; padding: 0.4rem 0.55rem; border: 1px solid var(--border); }
    th { background: #f9fafb; }
    .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.5rem; }
    .btn { font-size: 0.78rem; padding: 0.28rem 0.6rem; border-radius: 6px; border: 1px solid var(--border); background: var(--card); cursor: pointer; text-decoration: none; color: var(--text); }
    .btn:hover { border-color: var(--accent); color: var(--accent); }
  </style>
</head>
<body>
  <header>
    <h1>india-policy-diff</h1>
    <p class="sub">Open-source, provenance-verified policy diffs for Indian regulatory circulars (${totalDiffs} records across ${REGULATORS.length} regulators). Zero paid infrastructure.</p>
    <div class="links">
      <a class="chip" href="./feed.xml">RSS: All</a>
      ${sectorFeedLinks}
      <a class="chip" href="./api/v1/latest.json">JSON API</a>
      <a class="chip" href="./llms.txt">llms.txt</a>
      <a class="chip" href="./llms-full.txt">llms-full.txt</a>
      <a class="chip" href="https://github.com/shivambhotika/india-policy-diff">GitHub &amp; MCP</a>
    </div>
  </header>

  <div class="controls">
    <input id="q" type="search" placeholder="Search circulars, keywords, domains (e.g. NBFC, T+0, GST, DLT, cashless)..." aria-label="Search circulars" />
    <label style="font-size:0.84rem;display:flex;align-items:center;gap:0.35rem;cursor:pointer;">
      <input id="hideSup" type="checkbox" /> Hide superseded
    </label>
  </div>
  <div id="pills" class="pills"></div>
  <div class="meta-bar"><span id="count">Loading...</span><span>Base API: <code>${escapeXml(baseUrl)}/api/v1/</code></span></div>
  <main id="list"></main>

  <script>
    const REGS = ["ALL", ${REGULATORS.map((r) => `"${r}"`).join(", ")}];
    let allItems = [];
    let supersededSet = new Set();
    let activeReg = "ALL";

    function norm(s) { return String(s || "").trim().toLowerCase().replace(/\\s+/g, " "); }
    function esc(s) { return String(s || "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

    function renderPills() {
      const wrap = document.getElementById("pills");
      wrap.innerHTML = REGS.map(r => \`<button class="pill \${r === activeReg ? "active" : ""}" data-reg="\${r}">\${r}</button>\`).join("");
      wrap.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
        activeReg = btn.dataset.reg;
        renderPills();
        renderList();
      }));
    }

    function renderList() {
      const q = norm(document.getElementById("q").value);
      const hideSup = document.getElementById("hideSup").checked;
      const filtered = allItems.filter(item => {
        const isSup = supersededSet.has(norm(item.id)) || supersededSet.has(norm(item.circular_number));
        if (hideSup && isSup) return false;
        if (activeReg !== "ALL" && item.regulator !== activeReg) return false;
        if (!q) return true;
        const hay = norm([item.regulator, item.circular_number, item.title, item.what_changed, ...(item.affected_entities || []), ...(item.domains || [])].join(" "));
        return hay.includes(q);
      });

      document.getElementById("count").textContent = \`Showing \${filtered.length} of \${allItems.length} circulars\`;
      document.getElementById("list").innerHTML = filtered.map(item => {
        const isSup = supersededSet.has(norm(item.id)) || supersededSet.has(norm(item.circular_number));
        const domains = (item.domains || []).map(d => \`<span class="badge domain">\${esc(d)}</span>\`).join("");
        const numTable = (item.numeric_changes && item.numeric_changes.length)
          ? \`<table><thead><tr><th>Metric</th><th>Previous</th><th>New</th><th>Unit</th></tr></thead><tbody>\${item.numeric_changes.map(n => \`<tr><td>\${esc(n.metric)}</td><td>\${esc(n.previous_value)}</td><td><strong>\${esc(n.new_value)}</strong></td><td>\${esc(n.unit)}</td></tr>\`).join("")}</tbody></table>\`
          : "";
        const clauses = (item.changes || []).map(c => \`<p><strong>\${esc(c.clause)}</strong><br/><em>Previous:</em> \${esc(c.previous_rule)}<br/><em>New:</em> \${esc(c.new_rule)}\${c.action_required ? \`<br/><em>Action:</em> \${esc(c.action_required)}\` : ""}</p>\`).join("");
        const citation = \`\${item.regulator} \${item.circular_number} (Effective \${item.effective_date}) — \${item.source_url}\`;

        return \`<article class="card">
          <div class="card-top">
            <span class="badge">\${esc(item.regulator)}</span>
            <span class="badge \${isSup ? "sup" : "active"}">\${isSup ? "SUPERSEDED" : "ACTIVE"}</span>
            <code>\${esc(item.circular_number)}</code>
            \${domains}
          </div>
          <h2>\${esc(item.title)}</h2>
          <p class="summary">\${esc(item.what_changed)}</p>
          <div class="meta">
            <span><strong>Date:</strong> \${esc(item.date)}</span>
            <span><strong>Effective:</strong> \${esc(item.effective_date)}</span>
            <span><strong>OCR:</strong> \${esc(item.ocr_confidence)}</span>
            <span><strong>Entities:</strong> \${esc((item.affected_entities || []).join(", "))}</span>
          </div>
          <div class="actions">
            <a class="btn" href="\${esc(item.source_url)}" target="_blank" rel="noopener">Official Source</a>
            <a class="btn" href="./api/v1/diffs/\${esc(item.id)}.json" target="_blank">JSON Diff</a>
            <button class="btn copy-btn" data-cite="\${esc(citation)}">Copy Citation</button>
          </div>
          <details><summary>Clause Diff &amp; Numeric Thresholds</summary>\${numTable}\${clauses}</details>
        </article>\`;
      }).join("");

      document.querySelectorAll(".copy-btn").forEach(btn => btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.cite); btn.textContent = "Copied!"; setTimeout(() => btn.textContent = "Copy Citation", 1200); } catch {}
      }));
    }

    fetch("./api/v1/latest.json").then(r => r.json()).then(data => {
      allItems = data.items || [];
      supersededSet = new Set();
      for (const item of allItems) {
        for (const s of (item.superseded_circulars || [])) supersededSet.add(norm(s));
      }
      renderPills();
      renderList();
    });
    document.getElementById("q").addEventListener("input", renderList);
    document.getElementById("hideSup").addEventListener("change", renderList);
  </script>
</body>
</html>
`;
}

async function collectJsonFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectJsonFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files;
}

export interface BuildSiteResult {
  outDir: string;
  totalDiffs: number;
  filesWritten: number;
}

/**
 * Generates a zero-cost static public distribution bundle into `outDir` (e.g. dist-site/):
 * - Interactive Web Explorer (index.html)
 * - Static JSON API (/api/v1/latest.json, /api/v1/manifest.json, /api/v1/<reg>.json, /api/v1/diffs/<id>.json)
 * - Master, per-regulator, and sector RSS 2.0 feeds (/feed.xml, /feeds/*.xml)
 * - AI-agent index files (/llms.txt and /llms-full.txt)
 */
export async function buildStaticSite(
  dataDir: string,
  outDir: string,
  siteBaseUrl = "https://shivambhotika.github.io/india-policy-diff",
): Promise<BuildSiteResult> {
  const baseUrl = siteBaseUrl.replace(/\/+$/, "");
  const manifest = parseManifest(
    JSON.parse(await readFile(path.join(dataDir, "manifest.json"), "utf-8")),
  );

  const jsonFiles = await collectJsonFiles(path.join(dataDir, "diffs"));
  const diffs: RuleDiff[] = [];
  for (const file of jsonFiles) {
    diffs.push(parseRuleDiff(JSON.parse(await readFile(file, "utf-8"))));
  }
  diffs.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

  const supersededRefs = new Set<string>();
  for (const d of diffs) {
    for (const s of d.superseded_circulars) {
      supersededRefs.add(normalizeRef(s));
    }
  }

  await mkdir(path.join(outDir, "api/v1/diffs"), { recursive: true });
  await mkdir(path.join(outDir, "feeds"), { recursive: true });
  let filesWritten = 0;

  const writeText = async (relPath: string, content: string) => {
    await writeFile(path.join(outDir, relPath), content, "utf-8");
    filesWritten += 1;
  };
  const writeJson = async (relPath: string, payload: unknown) => {
    await writeText(relPath, `${JSON.stringify(payload, null, 2)}\n`);
  };

  await writeJson("api/v1/manifest.json", manifest);
  await writeJson("api/v1/latest.json", {
    generated_at: new Date().toISOString(),
    count: diffs.length,
    regulators: REGULATORS,
    items: diffs,
  });

  // Per-regulator JSON + per-regulator RSS feeds
  for (const reg of REGULATORS) {
    const regItems = diffs.filter((d) => d.regulator === reg);
    await writeJson(`api/v1/${reg.toLowerCase()}.json`, {
      regulator: reg,
      count: regItems.length,
      items: regItems,
    });
    await writeText(
      `feeds/${reg.toLowerCase()}.xml`,
      renderRssFeed(
        `india-policy-diff — ${reg} Circulars`,
        `Structured regulatory policy diffs for ${reg} circulars.`,
        baseUrl,
        regItems,
      ),
    );
  }

  // Sector RSS feeds
  for (const [slug, cfg] of Object.entries(SECTOR_FEEDS)) {
    const allowed = new Set<Regulator>(cfg.regulators);
    const sectorItems = diffs.filter((d) => allowed.has(d.regulator));
    await writeText(
      `feeds/${slug}.xml`,
      renderRssFeed(
        `india-policy-diff — ${cfg.title}`,
        `Curated regulatory policy diffs for ${cfg.title}.`,
        baseUrl,
        sectorItems,
      ),
    );
  }

  for (const diff of diffs) {
    await writeJson(`api/v1/diffs/${diff.id}.json`, diff);
  }

  // Master RSS feed
  await writeText(
    "feed.xml",
    renderRssFeed(
      "india-policy-diff — Indian Regulatory Policy Diffs",
      "Structured, provenance-verified policy diffs for RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, and TRAI circulars.",
      baseUrl,
      diffs,
    ),
  );

  // AI-agent discovery files: /llms.txt and /llms-full.txt
  await writeText("llms.txt", renderLlmsTxt(baseUrl, diffs, supersededRefs));
  await writeText("llms-full.txt", renderLlmsFullTxt(diffs, supersededRefs));

  // Interactive Static Web Explorer
  await writeText("index.html", renderInteractiveExplorerHtml(baseUrl, diffs.length));

  return { outDir, totalDiffs: diffs.length, filesWritten };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const dataDir = path.join(REPO_ROOT, "data");
  const outDir = path.join(REPO_ROOT, "dist-site");
  buildStaticSite(dataDir, outDir)
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error("[india-policy-diff] build-site failed:", err);
      process.exitCode = 1;
    });
}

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

const SECTOR_FEEDS: Record<
  string,
  { title: string; regulators?: Regulator[]; domains?: string[] }
> = {
  "vc-aif": {
    title: "VC, AIF, Angel Funds & Cross-Border Deals (SEBI AIF, RBI FEMA, Angel Tax, MCA)",
    domains: ["vc/aif", "vc/angel-fund", "fema/fdi", "fema/odi", "startups/fundraising", "corporate/demat"],
  },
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

const REGULATOR_LABELS: Record<Regulator, string> = {
  RBI: "Banking & RBI",
  CBIC: "GST (CBIC)",
  CBDT: "Income Tax (CBDT)",
  MCA: "Company Law (MCA)",
  EPFO: "PF & Payroll (EPFO)",
  SEBI: "Markets (SEBI)",
  IRDAI: "Insurance (IRDAI)",
  TRAI: "Telecom & SMS (TRAI)",
};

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
  <title>India Policy Diff — Plain-English Indian Regulatory Updates</title>
  <link rel="alternate" type="application/rss+xml" title="india-policy-diff RSS" href="./feed.xml" />
  <style>
    :root { --bg: #f8fafc; --card: #ffffff; --text: #0f172a; --muted: #64748b; --border: #e2e8f0; --accent: #1d4ed8; --danger: #b91c1c; --danger-bg: #fef2f2; --ok: #047857; --ok-bg: #ecfdf5; --wa: #15803d; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 4rem; line-height: 1.55; }
    header { margin-bottom: 1.4rem; }
    h1 { margin: 0 0 0.35rem; font-size: 1.8rem; letter-spacing: -0.02em; }
    .sub { color: var(--muted); margin: 0 0 1rem; font-size: 0.98rem; }
    .controls { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-bottom: 0.85rem; align-items: center; }
    input[type="search"] { flex: 1 1 280px; padding: 0.68rem 0.9rem; border: 1px solid var(--border); border-radius: 9px; font-size: 0.96rem; background: var(--card); }
    .pills { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.85rem; }
    .pill { border: 1px solid var(--border); background: var(--card); padding: 0.38rem 0.75rem; border-radius: 999px; font-size: 0.83rem; cursor: pointer; color: var(--text); }
    .pill.active { background: var(--text); color: #fff; border-color: var(--text); }
    .meta-bar { font-size: 0.85rem; color: var(--muted); margin-bottom: 0.85rem; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 1.15rem 1.3rem; margin-bottom: 1rem; break-inside: avoid; }
    .card-top { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; margin-bottom: 0.45rem; }
    .badge { font-size: 0.74rem; font-weight: 600; padding: 0.18rem 0.55rem; border-radius: 6px; background: #eff6ff; color: var(--accent); }
    .badge.sup { background: var(--danger-bg); color: var(--danger); }
    .badge.active { background: var(--ok-bg); color: var(--ok); }
    .card h2 { margin: 0.2rem 0 0.45rem; font-size: 1.1rem; }
    .summary { margin: 0 0 0.7rem; font-size: 0.95rem; }
    .action-box { background: #f8fafc; border-left: 3px solid var(--accent); padding: 0.55rem 0.8rem; border-radius: 0 6px 6px 0; font-size: 0.88rem; margin-bottom: 0.7rem; }
    .meta { font-size: 0.83rem; color: var(--muted); display: flex; flex-wrap: wrap; gap: 0.9rem; margin-bottom: 0.7rem; }
    details { border-top: 1px solid var(--border); padding-top: 0.6rem; margin-top: 0.55rem; font-size: 0.88rem; }
    summary { cursor: pointer; font-weight: 600; color: var(--accent); }
    table { width: 100%; border-collapse: collapse; margin: 0.6rem 0; font-size: 0.84rem; }
    th, td { text-align: left; padding: 0.42rem 0.6rem; border: 1px solid var(--border); }
    th { background: #f8fafc; }
    .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.55rem; }
    .btn { font-size: 0.8rem; padding: 0.34rem 0.7rem; border-radius: 7px; border: 1px solid var(--border); background: var(--card); cursor: pointer; text-decoration: none; color: var(--text); font-weight: 500; }
    .btn:hover { border-color: var(--accent); color: var(--accent); }
    .btn-wa { border-color: #bbf7d0; background: #f0fdf4; color: var(--wa); }
    .btn-wa:hover { border-color: var(--wa); color: var(--wa); }
    footer { margin-top: 2.5rem; padding-top: 1.25rem; border-top: 1px solid var(--border); font-size: 0.83rem; color: var(--muted); }
    .links { display: flex; flex-wrap: wrap; gap: 0.45rem; margin-top: 0.6rem; }
    .chip { display: inline-block; font-size: 0.78rem; padding: 0.22rem 0.58rem; border: 1px solid var(--border); border-radius: 999px; background: var(--card); color: var(--muted); text-decoration: none; }
    .chip:hover { border-color: var(--accent); color: var(--accent); }
    @media print {
      body { background: #fff; padding: 0; max-width: 100%; }
      .no-print, .controls, .pills, .actions, footer { display: none !important; }
      .card { border: 1px solid #cbd5e1; box-shadow: none; page-break-inside: avoid; }
      details { display: block; }
    }
  </style>
</head>
<body>
  <header>
    <h1>India Policy Diff</h1>
    <p class="sub">Plain-English "Before vs. After" updates for Indian Tax, GST, Company Law, Banking, PF &amp; Market circulars (${totalDiffs} tracked circulars).</p>
  </header>

  <div class="controls">
    <input id="q" type="search" placeholder="Search e.g. TDS, e-invoice, GSTR-2B, Rule 9B, PF, NBFC, KYC, cashless..." aria-label="Search circulars" />
    <label style="font-size:0.85rem;display:flex;align-items:center;gap:0.35rem;cursor:pointer;">
      <input id="hideSup" type="checkbox" checked /> Active rules only
    </label>
    <button class="btn no-print" id="printBtn" type="button">Print / Save PDF</button>
  </div>
  <div id="pills" class="pills"></div>
  <div class="meta-bar"><span id="count">Loading...</span><span>Verified against official government circulars</span></div>
  <main id="list"></main>

  <footer>
    <strong>For Developers, RSS Readers &amp; AI Agents:</strong>
    <div class="links">
      <a class="chip" href="./feed.xml">RSS: All</a>
      ${sectorFeedLinks}
      <a class="chip" href="./api/v1/latest.json">JSON API</a>
      <a class="chip" href="./llms.txt">llms.txt</a>
      <a class="chip" href="./llms-full.txt">llms-full.txt</a>
      <a class="chip" href="https://github.com/shivambhotika/india-policy-diff">GitHub &amp; MCP Server</a>
    </div>
    <p style="margin-top:0.65rem;">Base API: <code>${escapeXml(baseUrl)}/api/v1/</code> — Open-source public good. Always verify critical filings against the linked official government PDF.</p>
  </footer>

  <script>
    const REG_LABELS = ${JSON.stringify(REGULATOR_LABELS)};
    const REGS = ["ALL", "VC_AIF", ${REGULATORS.map((r) => `"${r}"`).join(", ")}];
    let allItems = [];
    let supersededSet = new Set();
    let activeReg = "ALL";

    function norm(s) { return String(s || "").trim().toLowerCase().replace(/\\s+/g, " "); }
    function esc(s) { return String(s || "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

    function renderPills() {
      const wrap = document.getElementById("pills");
      wrap.innerHTML = REGS.map(r => \`<button class="pill \${r === activeReg ? "active" : ""}" data-reg="\${r}">\${r === "ALL" ? "All Categories" : r === "VC_AIF" ? "VC / AIF &amp; Angels" : esc(REG_LABELS[r] || r)}</button>\`).join("");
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
        if (activeReg === "VC_AIF") {
          const doms = (item.domains || []).map(d => d.toLowerCase());
          if (!doms.some(d => ["vc/aif", "vc/angel-fund", "fema/fdi", "fema/odi", "startups/fundraising", "corporate/demat"].includes(d))) return false;
        } else if (activeReg !== "ALL" && item.regulator !== activeReg) {
          return false;
        }
        if (!q) return true;
        const hay = norm([item.regulator, REG_LABELS[item.regulator] || "", item.circular_number, item.title, item.what_changed, ...(item.affected_entities || []), ...(item.domains || [])].join(" "));
        return hay.includes(q);
      });

      document.getElementById("count").textContent = \`Showing \${filtered.length} of \${allItems.length} circulars\`;
      document.getElementById("list").innerHTML = filtered.map(item => {
        const isSup = supersededSet.has(norm(item.id)) || supersededSet.has(norm(item.circular_number));
        const regLabel = REG_LABELS[item.regulator] || item.regulator;
        const firstAction = (item.changes && item.changes[0] && item.changes[0].action_required) ? item.changes[0].action_required : "";
        const numTable = (item.numeric_changes && item.numeric_changes.length)
          ? \`<table><thead><tr><th>Metric</th><th>Before</th><th>After</th><th>Unit</th></tr></thead><tbody>\${item.numeric_changes.map(n => \`<tr><td>\${esc(n.metric)}</td><td>\${esc(n.previous_value)}</td><td><strong>\${esc(n.new_value)}</strong></td><td>\${esc(n.unit)}</td></tr>\`).join("")}</tbody></table>\`
          : "";
        const clauses = (item.changes || []).map(c => \`<p><strong>\${esc(c.clause)}</strong><br/><em>Old Rule:</em> \${esc(c.previous_rule)}<br/><em>New Rule:</em> \${esc(c.new_rule)}\${c.action_required ? \`<br/><em>Action Required:</em> \${esc(c.action_required)}\` : ""}</p>\`).join("");
        const citation = \`\${item.regulator} \${item.circular_number} (Effective \${item.effective_date}) — \${item.source_url}\`;
        const waText = [
          \`Regulatory Update — \${regLabel}\`,
          \`Circular: \${item.circular_number} (Effective: \${item.effective_date})\`,
          \`Status: \${isSup ? "SUPERSEDED (Replaced by newer circular)" : "Active"}\`,
          \`What Changed: \${item.what_changed}\`,
          firstAction ? \`Action Required: \${firstAction}\` : "",
          \`Official Circular: \${item.source_url}\`
        ].filter(Boolean).join("\\n");

        return \`<article class="card">
          <div class="card-top">
            <span class="badge">\${esc(regLabel)}</span>
            <span class="badge \${isSup ? "sup" : "active"}">\${isSup ? "SUPERSEDED — DO NOT USE" : "ACTIVE"}</span>
            <code>\${esc(item.circular_number)}</code>
          </div>
          <h2>\${esc(item.title)}</h2>
          <p class="summary">\${esc(item.what_changed)}</p>
          \${firstAction ? \`<div class="action-box"><strong>Action Required:</strong> \${esc(firstAction)}</div>\` : ""}
          \${numTable}
          <div class="meta">
            <span><strong>Published:</strong> \${esc(item.date)}</span>
            <span><strong>Effective From:</strong> \${esc(item.effective_date)}</span>
            <span><strong>Applies To:</strong> \${esc((item.affected_entities || []).join(", "))}</span>
          </div>
          <div class="actions">
            <button class="btn btn-wa copy-wa-btn" data-wa="\${esc(waText)}">Copy for WhatsApp / Client Email</button>
            <button class="btn copy-btn" data-cite="\${esc(citation)}">Copy Citation</button>
            <a class="btn" href="\${esc(item.source_url)}" target="_blank" rel="noopener">Official Govt PDF</a>
          </div>
          <details><summary>Full Before vs. After Clause Breakdown</summary>\${clauses}</details>
        </article>\`;
      }).join("");

      document.querySelectorAll(".copy-wa-btn").forEach(btn => btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.wa); btn.textContent = "Copied Client Update!"; setTimeout(() => btn.textContent = "Copy for WhatsApp / Client Email", 1500); } catch {}
      }));
      document.querySelectorAll(".copy-btn").forEach(btn => btn.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(btn.dataset.cite); btn.textContent = "Copied!"; setTimeout(() => btn.textContent = "Copy Citation", 1200); } catch {}
      }));
    }

    document.getElementById("printBtn").addEventListener("click", () => {
      document.querySelectorAll("details").forEach(d => d.setAttribute("open", "true"));
      window.print();
    });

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
    const allowedRegs = cfg.regulators ? new Set<Regulator>(cfg.regulators) : null;
    const allowedDomains = cfg.domains ? new Set<string>(cfg.domains) : null;
    const sectorItems = diffs.filter((d) => {
      if (allowedDomains) {
        return (d.domains ?? []).some((dom) => allowedDomains.has(dom.toLowerCase()));
      }
      return allowedRegs ? allowedRegs.has(d.regulator) : true;
    });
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

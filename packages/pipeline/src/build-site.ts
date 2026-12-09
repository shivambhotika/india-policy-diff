import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseManifest,
  parseRuleDiff,
  REGULATORS,
  type RuleDiff,
} from "@india-policy-diff/schema";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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
 * Generates a zero-cost static public distribution bundle (JSON API + RSS 2.0 feed + index.html)
 * from data/ into an ephemeral output directory (e.g. dist-site/) for GitHub Pages deployment.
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

  await mkdir(path.join(outDir, "api/v1/diffs"), { recursive: true });
  let filesWritten = 0;

  const writeJson = async (relPath: string, payload: unknown) => {
    await writeFile(path.join(outDir, relPath), `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
    filesWritten += 1;
  };

  await writeJson("api/v1/manifest.json", manifest);
  await writeJson("api/v1/latest.json", {
    generated_at: new Date().toISOString(),
    count: diffs.length,
    regulators: REGULATORS,
    items: diffs,
  });

  for (const reg of REGULATORS) {
    const regItems = diffs.filter((d) => d.regulator === reg);
    await writeJson(`api/v1/${reg.toLowerCase()}.json`, {
      regulator: reg,
      count: regItems.length,
      items: regItems,
    });
  }

  for (const diff of diffs) {
    await writeJson(`api/v1/diffs/${diff.id}.json`, diff);
  }

  // Generate RSS 2.0 feed (feed.xml)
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

  const feedXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    "    <title>india-policy-diff — Indian Regulatory Policy Diffs</title>",
    `    <link>${escapeXml(baseUrl)}</link>`,
    "    <description>Structured, provenance-verified policy diffs for RBI, EPFO, CBDT, SEBI, IRDAI, MCA, CBIC, and TRAI circulars.</description>",
    `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
    rssItems,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");

  await writeFile(path.join(outDir, "feed.xml"), feedXml, "utf-8");
  filesWritten += 1;

  const regLinks = REGULATORS.map(
    (r) =>
      `<li><a href="./api/v1/${r.toLowerCase()}.json"><code>/api/v1/${r.toLowerCase()}.json</code></a> (${diffs.filter((d) => d.regulator === r).length})</li>`,
  ).join("\n      ");

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>india-policy-diff — Public Indian Regulatory Diff API &amp; RSS</title>
  <link rel="alternate" type="application/rss+xml" title="india-policy-diff RSS" href="./feed.xml" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 760px; margin: 2.5rem auto; padding: 0 1.25rem; line-height: 1.6; color: #111; }
    code { background: #f3f4f6; padding: 0.15rem 0.35rem; border-radius: 4px; font-size: 0.92em; }
    ul { padding-left: 1.25rem; }
  </style>
</head>
<body>
  <h1>india-policy-diff</h1>
  <p>Open-source, zero-cost structured policy diffs for Indian regulatory circulars (${diffs.length} tracked records across ${REGULATORS.length} regulators).</p>
  <h2>Public Feeds &amp; Static JSON API</h2>
  <ul>
    <li><a href="./feed.xml"><code>/feed.xml</code></a> — RSS 2.0 feed for Slack, Discord, and RSS readers</li>
    <li><a href="./api/v1/latest.json"><code>/api/v1/latest.json</code></a> — All tracked diffs sorted by date</li>
    <li><a href="./api/v1/manifest.json"><code>/api/v1/manifest.json</code></a> — SHA-256 provenance manifest</li>
    ${regLinks}
  </ul>
  <p>Source &amp; MCP Server: <a href="https://github.com/shivambhotika/india-policy-diff">github.com/shivambhotika/india-policy-diff</a></p>
</body>
</html>
`;

  await writeFile(path.join(outDir, "index.html"), indexHtml, "utf-8");
  filesWritten += 1;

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

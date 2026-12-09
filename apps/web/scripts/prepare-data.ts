import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStaticSite } from "@india-policy-diff/pipeline";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const PUBLIC_DIR = path.resolve(__dirname, "../public");

const siteBaseUrl =
  process.env.SITE_BASE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://legalshegal.vercel.app");

async function main() {
  const result = await buildStaticSite(DATA_DIR, PUBLIC_DIR, siteBaseUrl);
  // Remove buildStaticSite's raw index.html so Vite serves our React app index.html
  await rm(path.join(PUBLIC_DIR, "index.html"), { force: true });
  console.log(`[legalshegal] Prepared ${result.totalDiffs} circulars (${result.filesWritten - 1} static API/RSS/llms files)`);
}

main().catch((err) => {
  console.error("[legalshegal] prepare-data failed:", err);
  process.exitCode = 1;
});

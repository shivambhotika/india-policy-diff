import path from "node:path";
import { fileURLToPath } from "node:url";
import { RegulatorSchema, type Regulator } from "@india-policy-diff/schema";
import { GeminiProvider, OfflineExtractorProvider, OllamaProvider } from "./providers/index.js";
import { runSync } from "./sync.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function parseArgs(argv: string[]) {
  let offline = false;
  let dryRun = false;
  let force = false;
  let enableOcrFallback = false;
  let concurrency: number | undefined;
  let providerMode: "auto" | "ollama" | "gemini" | "offline" = "auto";
  let regulators: Regulator[] | undefined;
  let dataDir = path.join(REPO_ROOT, "data");
  let fixturesDir = path.join(REPO_ROOT, "fixtures");
  let limitPerRegulator: number | undefined;

  for (const arg of argv) {
    if (arg === "--offline") {
      offline = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--ocr") {
      enableOcrFallback = true;
    } else if (arg.startsWith("--concurrency=")) {
      concurrency = Number.parseInt(arg.slice("--concurrency=".length), 10);
    } else if (arg.startsWith("--provider=")) {
      const value = arg.slice("--provider=".length);
      if (value === "ollama" || value === "gemini" || value === "offline") {
        providerMode = value;
      }
    } else if (arg.startsWith("--regulator=")) {
      const values = arg
        .slice("--regulator=".length)
        .split(",")
        .map((v) => v.trim().toUpperCase())
        .filter(Boolean);
      regulators = values.map((v) => RegulatorSchema.parse(v));
    } else if (arg.startsWith("--data-dir=")) {
      dataDir = path.resolve(arg.slice("--data-dir=".length));
    } else if (arg.startsWith("--fixtures-dir=")) {
      fixturesDir = path.resolve(arg.slice("--fixtures-dir=".length));
    } else if (arg.startsWith("--limit=")) {
      limitPerRegulator = Number.parseInt(arg.slice("--limit=".length), 10);
    }
  }

  return {
    offline,
    dryRun,
    force,
    enableOcrFallback,
    concurrency,
    providerMode,
    regulators,
    dataDir,
    fixturesDir,
    limitPerRegulator,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const provider =
    args.providerMode === "offline" || (args.providerMode === "auto" && args.offline)
      ? new OfflineExtractorProvider()
      : args.providerMode === "gemini" || (args.providerMode === "auto" && Boolean(process.env.GEMINI_API_KEY))
        ? new GeminiProvider()
        : new OllamaProvider();

  const report = await runSync({
    dataDir: args.dataDir,
    fixturesDir: args.fixturesDir,
    regulators: args.regulators,
    offline: args.offline,
    dryRun: args.dryRun,
    force: args.force,
    enableOcrFallback: args.enableOcrFallback,
    concurrency: args.concurrency,
    provider,
    limitPerRegulator: args.limitPerRegulator,
  });

  console.log(
    JSON.stringify(
      {
        mode: args.offline ? "offline-fixtures" : "live",
        provider: args.dryRun ? "skipped (dry-run)" : provider.name,
        ...report,
      },
      null,
      2,
    ),
  );

  if (report.errors.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[india-policy-diff] Sync failed:", error);
  process.exitCode = 1;
});

import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateDataDirectory } from "./validate-data.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

async function main() {
  const dirArg = process.argv.slice(2).find((arg) => arg.startsWith("--data-dir="));
  const dataDir = dirArg
    ? path.resolve(dirArg.slice("--data-dir=".length))
    : path.join(REPO_ROOT, "data");

  const result = await validateDataDirectory(dataDir);
  console.log(JSON.stringify(result, null, 2));

  if (!result.valid) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[india-policy-diff] Data validation crashed:", error);
  process.exitCode = 1;
});

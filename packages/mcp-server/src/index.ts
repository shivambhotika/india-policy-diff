#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createPolicyDiffServer } from "./server.js";

export * from "./bm25.js";
export * from "./store.js";
export * from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, "../../../data");
const DEFAULT_REMOTE_URL = "https://shivambhotika.github.io/india-policy-diff";

async function main() {
  const argv = process.argv.slice(2);
  const remoteFlag = argv.find((a) => a === "--remote" || a.startsWith("--remote="));
  const remoteBaseUrl = remoteFlag
    ? remoteFlag.includes("=")
      ? remoteFlag.slice("--remote=".length)
      : (process.env.REMOTE_API_URL ?? DEFAULT_REMOTE_URL)
    : process.env.REMOTE_API_URL;

  const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DEFAULT_DATA_DIR;
  const { server } = createPolicyDiffServer(
    remoteBaseUrl ? { remoteBaseUrl } : { dataDir },
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((error) => {
    console.error("[india-policy-diff-mcp] Fatal error:", error);
    process.exitCode = 1;
  });
}

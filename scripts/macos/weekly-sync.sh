#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
REPO_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO_DIR"

export OLLAMA_BASE_URL="${OLLAMA_BASE_URL:-http://localhost:11434}"
export OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3.5:2b}"

echo "[$(date -Iseconds)] Starting weekly india-policy-diff sync (model=$OLLAMA_MODEL)"
pnpm sync -- --regulator=rbi,sebi,epfo --limit=5
pnpm validate:data
echo "[$(date -Iseconds)] Weekly sync complete. Review changes with: git status"

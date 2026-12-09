.PHONY: install sync sync-offline sync-dry-run mcp test typecheck build clean

install:
	pnpm install

sync:
	pnpm sync

sync-offline:
	pnpm sync:offline

sync-dry-run:
	pnpm sync:dry-run

mcp:
	pnpm mcp

test:
	pnpm test

typecheck:
	pnpm typecheck

build:
	pnpm build

clean:
	pnpm clean

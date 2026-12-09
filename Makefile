.PHONY: install sync sync-offline mcp test typecheck build clean

install:
	pnpm install

sync:
	pnpm sync

sync-offline:
	pnpm sync:offline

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

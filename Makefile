# Built on macOS. hydra-web.html is generated but committed: it is the file people copy.
WEB = web.html game.html view.html aim.js hydra.js three.module.min.js three.core.min.js

help: ## Show this list
	@awk -F':.*## ' '/^[a-z_-]+:.*## /{printf "  make %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

hydra: hydra.c ## Build the Mac reader
	clang -std=c11 -O2 -Wall -Wextra -o $@ $< -framework IOKit -framework CoreFoundation

game: hydra ## Play the duck range
	python3 view.py --game

view: hydra ## Open the 3D view
	python3 view.py

web: hydra-web.html ## Build the browser-only version (WebHID, also for Windows)
hydra-web.html: build_web.py $(WEB)
	python3 build_web.py

build/read_reports: tests/read_reports.c hydra.c
	@mkdir -p build
	clang -std=c11 -O2 -Wall -Wextra -o $@ $< -framework IOKit -framework CoreFoundation

test: test-quick ## Run every test (no Hydra needed, about 12 s)
	node tests/browser.mjs

test-quick: hydra build/read_reports ## Run the tests that need no browser
	./hydra --selftest
	node tests/readers.mjs
	node tests/aim.mjs
	python3 build_web.py --check

AST = command -v ast >/dev/null || { echo "ast is not installed. Get it at https://epatel.github.io/ai-setup-tool/"; exit 1; }

tools: ## Show the installed agent tools
	@$(AST); ast status

tools_update: ## Update the agent tools, then show what changed
	@$(AST); ast update && git diff --stat

.PHONY: help game view web test test-quick tools tools_update

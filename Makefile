# Built on macOS. hydra-web.html is generated but committed: it is the file people copy.
WEB = $(wildcard web/*.html web/*.js web/vendor/*.js)
CC_MAC = @mkdir -p build && clang -std=c11 -O2 -Wall -Wextra -o $@ $< -framework IOKit -framework CoreFoundation

help: ## Show this list
	@awk -F':.*## ' '/^[a-z_-]+:.*## /{printf "  make %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

hydra: build/hydra ## Build the Mac reader
build/hydra: mac/hydra.c mac/hydra_usb.h
	$(CC_MAC)

game: hydra ## Play the duck range
	python3 mac/view.py --game

view: hydra ## Open the 3D view
	python3 mac/view.py

web: hydra-web.html ## Build the browser-only version (WebHID, also for Windows)
hydra-web.html: web/build.py $(WEB)
	python3 web/build.py

api: ## Generate code and documentation from the definitions in api/
	python3 api/generate.py

build/read_reports: tests/read_reports.c mac/hydra.c mac/hydra_usb.h
	$(CC_MAC)

test: test-quick ## Run every test (no Hydra needed, about 12 s)
	node tests/browser.mjs

test-quick: hydra build/read_reports ## Run the tests that need no browser
	build/hydra --selftest
	python3 api/generate.py --check
	node tests/contracts.mjs
	node tests/readers.mjs
	node tests/aim.mjs
	python3 web/build.py --check

AST = command -v ast >/dev/null || { echo "ast is not installed. Get it at https://epatel.github.io/ai-setup-tool/"; exit 1; }

tools: ## Show the installed agent tools
	@$(AST); ast status

tools_update: ## Update the agent tools, then show what changed
	@$(AST); ast update && git diff --stat

.PHONY: help hydra api game view web test test-quick tools tools_update

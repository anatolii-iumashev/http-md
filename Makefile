# http-md — build and install both plugins
CODE ?= code
# Which hosts `release-local` prepares: vscode, obsidian or both.
HOST ?= both

VSCODE_DIR := includes/vs-code
OBSIDIAN_DIR := includes/obsidian
VSIX_DIR := $(VSCODE_DIR)/dist

# Obsidian version comes from the manifest and defines the build folder.
OBSIDIAN_VERSION := $(shell node -p "require('./$(OBSIDIAN_DIR)/manifest.json').version")
OBSIDIAN_BUILD := $(OBSIDIAN_DIR)/dist/http-md-$(OBSIDIAN_VERSION)
OBSIDIAN_PLUGIN_DIR := $(VAULT)/.obsidian/plugins/http-md

.PHONY: help build build-vscode build-obsidian package-vscode release-local \
	install install-vscode install-obsidian list list-vscode list-obsidian

help:
	@echo "make build             — build both plugins"
	@echo "make build-vscode      — bundle the VS Code extension → $(VSCODE_DIR)/dist/extension.js"
	@echo "make build-obsidian    — build the Obsidian plugin → $(OBSIDIAN_DIR)/dist/http-md-<version>/"
	@echo ""
	@echo "make release-local HOST=vscode|obsidian|both VERSION=x.y.z — reproduce a release locally → build/release/"
	@echo "  HOST defaults to both; writes the version into that host's manifests temporarily"
	@echo ""
	@echo "make install           — install VS Code via the code CLI; Obsidian too when VAULT is set"
	@echo "make install-vscode    — package and install the newest .vsix with code --install-extension"
	@echo "make install-obsidian  — copy the built plugin into a vault (requires VAULT=...)"
	@echo "  example: make install-obsidian VAULT=/path/to/vault"
	@echo ""
	@echo "make list              — list built .vsix files and Obsidian version folders"

build: build-vscode build-obsidian

build-vscode:
	npm run build:vscode

build-obsidian:
	npm run build:obsidian

package-vscode:
	npm run package

release-local:
	@if [ -z "$(VERSION)" ]; then \
		echo "Set VERSION=x.y.z: make release-local VERSION=0.1.3 [HOST=vscode|obsidian|both]"; exit 1; \
	fi
	@set -e; \
	hosts="$(HOST)"; \
	if [ "$$hosts" = "both" ] || [ -z "$$hosts" ]; then hosts="vscode obsidian"; fi; \
	for host in $$hosts; do node scripts/release/prepare-release.mjs "$$host" "$(VERSION)"; done; \
	npm ci; \
	npm run check; \
	for host in $$hosts; do node scripts/release/package.mjs "$$host" "$(VERSION)"; done; \
	echo ""; \
	echo "Artifacts in build/release/. Revert the temporary version bump with:"; \
	echo "  git checkout -- package-lock.json includes/vs-code/package.json includes/obsidian/{package.json,manifest.json,versions.json}"

install:
	@$(MAKE) --no-print-directory install-vscode
	@if [ -z "$(VAULT)" ]; then \
		echo "VAULT is not set — skipped Obsidian install (use: make install-obsidian VAULT=/path/to/vault)"; \
	else \
		$(MAKE) --no-print-directory install-obsidian; \
	fi

install-vscode: package-vscode
	@VSIX="$$(ls -1 $(VSIX_DIR)/*.vsix 2>/dev/null | sort -V | tail -n 1)"; \
	if [ -z "$$VSIX" ]; then \
		echo "No .vsix in $(VSIX_DIR)/"; exit 1; \
	fi; \
	echo "Installing $$VSIX"; \
	$(CODE) --install-extension "$$VSIX" --force

install-obsidian: build-obsidian
	@if [ -z "$(VAULT)" ]; then \
		echo "Set VAULT=/path/to/vault: make install-obsidian VAULT=/path/to/vault"; exit 1; \
	fi; \
	if [ ! -d "$(VAULT)/.obsidian" ]; then \
		echo "Not an Obsidian vault (no .obsidian directory): $(VAULT)"; exit 1; \
	fi; \
	mkdir -p "$(OBSIDIAN_PLUGIN_DIR)"; \
	cp "$(OBSIDIAN_BUILD)/manifest.json" "$(OBSIDIAN_BUILD)/versions.json" \
		"$(OBSIDIAN_BUILD)/main.js" "$(OBSIDIAN_BUILD)/styles.css" \
		"$(OBSIDIAN_PLUGIN_DIR)/"; \
	echo "Installed http-md $(OBSIDIAN_VERSION) into $(OBSIDIAN_PLUGIN_DIR)"; \
	echo "Enable it in Obsidian → Settings → Community plugins (reload the app if it was already enabled)."

list: list-vscode list-obsidian

list-vscode:
	@ls -1 $(VSIX_DIR)/*.vsix 2>/dev/null || echo "No .vsix in $(VSIX_DIR)/"

list-obsidian:
	@ls -1d $(OBSIDIAN_DIR)/dist/http-md-*/ 2>/dev/null || echo "No Obsidian builds in $(OBSIDIAN_DIR)/dist/"

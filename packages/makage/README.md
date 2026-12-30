# makage

<p align="center">
  <img src="https://raw.githubusercontent.com/constructive-io/makage/refs/heads/main/docs/img/logo.svg" width="80">
  <br />
  Tiny build helper for monorepo packages
  <br />
  <a href="https://github.com/constructive-io/makage/actions/workflows/ci.yml">
    <img height="20" src="https://github.com/constructive-io/makage/actions/workflows/ci.yml/badge.svg" />
  </a>
  <a href="https://github.com/constructive-io/makage/blob/main/LICENSE">
    <img height="20" src="https://img.shields.io/badge/license-MIT-blue.svg"/>
  </a>
</p>

`makage` is a tiny, cross-platform build helper that replaces common build tools like `cpy` and `rimraf`. It provides essential commands for managing CJS-first dual-format package builds in monorepos.

> **makage** = `make` + `package`. A delightful portmanteau, like brunch for build tools—except makage actually gets things done.

## Install

```sh
npm install makage
```

## Quick Start

Replace your existing build scripts with `makage`:

```json
{
  "scripts": {
    "build": "makage build",
    "build:dev": "makage build --dev",
    "prepublishOnly": "npm run build"
  }
}
```

## Before & After

See how `makage` simplifies your build scripts:

### Development Builds

**Before:**
```json
"build:dev": "npm run clean; tsc -p tsconfig.json --declarationMap; tsc -p tsconfig.esm.json --declarationMap; npm run copy"
```

**After:**
```json
"build:dev": "makage build --dev"
```

Or if you need more control:
```json
"build:dev": "makage clean && makage build-ts --dev && makage copy"
```

### Copying Files

**Before:**
```json
"copy": "copyfiles -f ../../LICENSE README.md package.json dist"
```

**After:**
```json
"copy": "makage copy ../../LICENSE README.md package.json dist --flat"
```

**Bonus:** Add `--footer` to automatically concatenate your README with a footer:
```json
"copy": "makage copy ../../LICENSE README.md package.json dist --flat --footer"
```

### Copying with Glob Patterns

**Before:**
```json
"copy:sql": "copyfiles -f src/migrate/sql/* dist/migrate/sql && copyfiles -f src/migrate/sql/* dist/esm/migrate/sql"
```

**After:**
```json
"copy:sql": "makage copy src/migrate/sql/* dist/migrate/sql --flat && makage copy src/migrate/sql/* dist/esm/migrate/sql --flat"
```

Or with recursive patterns:
```json
"copy:all-sql": "makage copy src/**/*.sql dist/sql --flat"
```

> **Note:** For convenience, `makage assets` combines copy + footer functionality and is kept for backwards compatibility.

## Assumptions

This tool is designed for monorepos that follow a specific package structure. If you use packages the way we do, `makage` assumes:

- **`dist/` folder** - Your build output goes to a `dist/` directory
- **pnpm workspaces** - You're using pnpm workspace protocol for internal dependencies
- **`publishConfig.directory` set to `dist`** - Your `package.json` publishes from the `dist/` folder
  - This enables tree-shaking with deep imports and modular development
- **Shared LICENSE** - The `LICENSE` file in the monorepo root is copied to each package when published
- **Assets copied to `dist/`** - Before publishing, assets (LICENSE, README, package.json) are copied into `dist/` so pnpm can publish them from there
- **Optional: `FOOTER.md`** - If present in a package directory, it will be appended to `README.md` before being copied to `dist/`

These conventions allow for clean package distribution while maintaining a modular development structure.

## Features

- **One-command builds** - `makage build` runs clean, TypeScript compilation, and asset copying
- **Development mode** - Add `--dev` for source maps and faster iteration
- **Glob pattern support** - Copy files using patterns like `src/**/*.sql` (replacement for `copyfiles`)
- **Cross-platform copy** - Copy files with `--flat` and `--footer` options (replacement for `cpy`)
- **Cross-platform clean** - Recursively remove directories (replacement for `rimraf`)
- **README + Footer concatenation** - Combine README with footer content before publishing
- **Assets helper** - One-command copying of LICENSE, README, and package.json
- **Build TypeScript helper** - Run both CJS and ESM TypeScript builds
- **Update workspace dependencies** - Automatically convert internal package references to `workspace:*`
- **Fast native TypeScript 7 compilation** - Bundles platform-native `@typescript/typescript-*` binaries (`optionalDependencies`) with automatic fallback to workspace `tsc` for legacy TS 5 configs

## Usage

### CLI Commands

```bash
# Full build (clean + build-ts + assets)
makage build

# Full build with development mode (adds --declarationMap)
makage build --dev

# Clean build directories (defaults to "dist")
makage clean
makage clean dist build temp  # or specify multiple directories

# Build TypeScript (both CJS and ESM)
makage build-ts

# Build TypeScript with source maps for development
makage build-ts --dev

# Copy files to destination
makage copy ../../LICENSE README.md package.json dist --flat

# Copy files with glob patterns
makage copy src/migrate/sql/* dist/migrate/sql --flat
makage copy src/**/*.sql dist/sql --flat

# Copy with automatic README + footer concatenation
makage copy ../../LICENSE README.md package.json dist --flat --footer

# Copy standard assets (LICENSE, package.json, README+FOOTER)
makage assets

# Concatenate README with footer (lower-level command)
makage readme-footer --source README.md --footer FOOTER.md --dest dist/README.md

# Update workspace dependencies
makage update-workspace

# Update this workspace from sibling repos checked out next to it
makage deps constructive
makage deps --all --dry-run
```

## Commands

### `makage build [--dev] [--compiler auto|ts7|tsc] [--sequential]`

Complete clean build workflow that runs `clean`, `build-ts`, `assets`, and `check-publish`.

- Uses the bundled native TypeScript 7.1.2 compiler directly when `tsconfig.json` is TS 7-compatible, and automatically falls back to the workspace `tsc` for TS 5 configs (e.g. `moduleResolution: "node"`, `baseUrl`, or omitted TS 5 defaults) or when installed with `--no-optional`
- Runs primary CJS compilation (with full type-checking and `.d.ts` output) and secondary ESM emit (`--noCheck --declaration false`) in parallel whenever output directories are disjoint
- Use `--dev` to enable `--declarationMap` on the CJS build
- Use `--compiler tsc` (or `MAKAGE_COMPILER=tsc`) to force the workspace `tsc`, or `--sequential` (or `MAKAGE_SEQUENTIAL=1`) to run CJS then ESM sequentially

> **Note:** Workspaces using TS 5 fallback, `--no-optional`, or platforms outside the bundled `@typescript/typescript-*` targets should keep `typescript` in workspace `devDependencies`.

```bash
makage build                # clean production build (CJS-first + parallel ESM)
makage build --dev          # development build with declaration source maps
makage build --compiler tsc # force workspace tsc
```

### `makage clean [path...]`

Recursively removes one or more paths. Defaults to removing `dist` if no paths are specified.

```bash
makage clean              # removes dist
makage clean dist build temp  # removes multiple directories
```

### `makage copy [...sources] <dest> [--flat] [--footer]`

Copy files to a destination directory.

- Use `--flat` to copy files directly into the destination without preserving directory structure
- Use `--footer` to automatically concatenate README.md with ../../FOOTER.md during copy
- Supports glob patterns: `*` (any files), `**` (recursive), `?` (single char)
- Last argument is the destination, all others are sources

```bash
makage copy ../../LICENSE README.md dist --flat
makage copy ../../LICENSE README.md package.json dist --flat --footer
makage copy src/migrate/sql/* dist/migrate/sql --flat
makage copy src/**/*.sql dist/sql --flat
```

### `makage readme-footer --source <file> --footer <file> --dest <file>`

Concatenate a README with a footer file, separated by a horizontal rule.

```bash
makage readme-footer --source README.md --footer FOOTER.md --dest dist/README.md
```

### `makage assets`

Combines common asset copying tasks:
1. Copies `../../LICENSE` to `dist/`
2. Copies `package.json` to `dist/`
3. Concatenates `README.md` + `FOOTER.md` into `dist/README.md`

```bash
makage assets
```

### `makage build-ts [--dev] [--compiler auto|ts7|tsc] [--sequential] [--esm-declarations] [--esm-check]`

Runs CJS-first TypeScript compilation for both CommonJS and ESM in parallel:
1. Primary CJS pass (`tsconfig.json`): full type-checking + `.js` + `.d.ts` (plus `--declarationMap` in `--dev`)
2. Secondary ESM pass (`tsconfig.esm.json`, skipped if absent): runs concurrently with `--noCheck` and `--declaration false` (unless `tsconfig.esm.json` explicitly sets `"declaration": true`, `package.json` references `esm/*.d.ts`, or `--esm-declarations` is passed)

- Uses the bundled native TypeScript 7 platform binary directly when compatible (`--compiler auto`), falling back automatically to workspace `tsc` for legacy configs
- Use `--dev` to add `--declarationMap` for better debugging experience

```bash
makage build-ts       # production build
makage build-ts --dev # development build with source maps
```

### `makage update-workspace`

Updates all internal package dependencies to use the `workspace:*` protocol. This is useful in monorepos when you want to ensure all cross-package references use workspace linking.

Run from the monorepo root:

```bash
makage update-workspace
```

This will:
1. Scan all packages in the `packages/` directory
2. Identify internal package names
3. Update all dependencies, devDependencies, peerDependencies, and optionalDependencies
4. Convert version numbers to `workspace:*` for internal packages

### `makage update-deps --from <source> --in <target> [--dry-run]`

Updates outdated cross-repo dependencies by comparing a source pnpm workspace against a target repo, rewriting the target's `package.json` files in place. Outputs structured JSON to stdout for CI integration. Use `--dry-run` to detect without writing.

```bash
makage update-deps --from ./constructive --in .
makage update-deps --from ./constructive --in . --dry-run
```

| Flag | Description |
|------|-------------|
| `--from` | Path to the source pnpm workspace (must contain `pnpm-workspace.yaml`) |
| `--in` | Path to the target repo to scan for outdated deps |
| `--dry-run` | Detect only — do not write any files (alias: `--check`) |

**How it works:**
1. Reads `pnpm-workspace.yaml` from the source to discover all published packages and their versions
2. Scans all `package.json` files in the target repo (workspace-aware or recursive scan). Workspace patterns are expanded the way pnpm expands them, so interior `*` segments work (`functions/*/handlers/*`, `functions/*/pages`), as do `!` exclusions
3. Cross-references `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies`
4. Compares version strings (strips `^`/`~` prefixes) to determine what's outdated
5. Rewrites outdated version specs in place, preserving `^`/`~` prefixes and file formatting; `workspace:` deps are left untouched (skipped with `--dry-run`)
6. Resolves `catalog:` / `catalog:<name>` specs against the catalogs in the target's `pnpm-workspace.yaml` and bumps the **catalog entry** instead of the manifest — see below
7. Outputs a JSON result with `sourcePackages`, `matchedPackages`, `outdatedPackages`, `updatedFiles`, `warnings`, `dry_run`, and `has_dep_changes`

**pnpm catalogs:**

A dependency declared as `"typescript": "catalog:"` gets its version from `catalog:` (or `catalogs.<name>:` for `catalog:<name>`) in the target's `pnpm-workspace.yaml`. `update-deps`:

- bumps the catalog entry in `pnpm-workspace.yaml`, rewriting just that one line so surrounding comments and formatting survive
- reports a cataloged dependency **once** (with `catalog` set and `file: pnpm-workspace.yaml`), not once per consuming manifest
- bumps a manifest that overrides a cataloged dep with an explicit range **in place**, like any other semver spec — the override stays an override
- adds a `warnings` entry when a manifest requests `catalog:` for a dep that has no catalog entry, rather than skipping it silently

**Output format:**
```json
{
  "sourcePackages": [{ "name": "@constructive/foo", "version": "1.2.3", "path": "packages/foo" }],
  "matchedPackages": [
    { "name": "@constructive/foo", "currentVersion": "^1.1.0", "availableVersion": "1.2.3", "depType": "dependencies", "consumer": "@myapp/bar", "file": "application/bar/package.json", "outdated": true },
    { "name": "@constructive/baz", "currentVersion": "^2.0.0", "availableVersion": "2.1.0", "depType": "dependencies", "consumer": "catalog:", "file": "pnpm-workspace.yaml", "catalog": "default", "outdated": true }
  ],
  "outdatedPackages": [/* subset where outdated=true */],
  "updatedFiles": ["application/bar/package.json", "pnpm-workspace.yaml"],
  "warnings": [],
  "dry_run": false,
  "has_dep_changes": true
}
```

This command supports automated dependency updates in downstream repos when the source workspace publishes new package versions.

### `makage deps <sibling-repo...> [--all] [--list] [--dry-run] [--install] [--json]`

Local front end for `update-deps` that assumes all your repos are siblings on disk. A bare name resolves to `../<name>` relative to the current workspace root, so there are no `--from`/`--in` paths to type.

```bash
makage deps constructive                    # update from ../constructive
makage deps constructive pgsql-parser       # update from several siblings
makage deps --all --dry-run                 # preview updates from every sibling workspace
makage deps constructive --install          # then run pnpm install if anything changed
makage deps --list                          # list sibling workspaces
```

| Flag | Description |
|------|-------------|
| `--all` | Update from every sibling directory that is a pnpm workspace |
| `--list` | List sibling workspaces and exit |
| `--dry-run` | Detect only — do not write any files (alias: `--check`) |
| `--install` | Run `pnpm install` in the target workspace when something changed |
| `--json` | Emit the structured summary on stdout (logs stay on stderr) |
| `--in` | Target workspace to update (defaults to the workspace root above `cwd`) |

Names containing a path separator (or starting with `.` / `/`) are treated as paths, so `makage deps ../../other/repo` works too. Each sibling must contain a `pnpm-workspace.yaml`, otherwise the command fails loudly instead of silently skipping it.

Recommended per-repo scripts:

```json
{
  "scripts": {
    "deps:constructive": "makage deps constructive",
    "deps:pgsql-parser": "makage deps pgsql-parser",
    "deps:siblings": "makage deps --all"
  }
}
```

## Why makage?

Most monorepo packages need the same basic build operations:
- Clean output directories
- Copy LICENSE and README to distribution
- Build TypeScript for both CJS and ESM

Instead of installing multiple tools (`cpy`, `rimraf`, `copyfiles`, etc.) in every package, `makage` provides these essentials in one lightweight CLI.

## Development

### Setup

1. Clone the repository:

```bash
git clone https://github.com/constructive-io/makage.git
```

2. Install dependencies:

```bash
cd makage
pnpm install
pnpm build
```

3. Test the package:

```bash
cd packages/makage
pnpm test:watch
```

## Credits

Built for developers, with developers.  
👉 https://constructive.io

## Disclaimer

AS DESCRIBED IN THE LICENSES, THE SOFTWARE IS PROVIDED "AS IS", AT YOUR OWN RISK, AND WITHOUT WARRANTIES OF ANY KIND.

No developer or entity involved in creating this software will be liable for any claims or damages whatsoever associated with your use, inability to use, or your interaction with other users of the code, including any direct, indirect, incidental, special, exemplary, punitive or consequential damages, or loss of profits, cryptocurrencies, tokens, or anything else of value.
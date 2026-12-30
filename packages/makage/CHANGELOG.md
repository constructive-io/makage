# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## [0.8.3](https://github.com/constructive-io/makage/compare/makage@0.8.2...makage@0.8.3) (2026-12-30)

### Performance Improvements

- **build:** speed up builds 10x-18x with native TypeScript 7 and parallel CJS/ESM emit ([#21](https://github.com/constructive-io/makage/issues/21)) ([5472193](https://github.com/constructive-io/makage/commit/5472193611058dc12112df7ad3961fd928a0e226))

## [0.8.2](https://github.com/constructive-io/makage/compare/makage@0.8.1...makage@0.8.2) (2026-11-23)

**Note:** Version bump only for package makage

## [0.8.1](https://github.com/constructive-io/makage/compare/makage@0.8.0...makage@0.8.1) (2026-11-22)

**Note:** Version bump only for package makage

# [0.8.0](https://github.com/constructive-io/makage/compare/makage@0.7.0...makage@0.8.0) (2026-09-01)

### Bug Fixes

- **check-publish:** only fail on workspace: specs the publish step cannot resolve ([c423c42](https://github.com/constructive-io/makage/commit/c423c4210fc0cefcb08691616e3be8f040446d82))

# [0.7.0](https://github.com/constructive-io/makage/compare/makage@0.6.0...makage@0.7.0) (2026-08-18)

### Features

- **update-deps:** resolve pnpm catalog specs and expand workspace patterns like pnpm ([6e1d906](https://github.com/constructive-io/makage/commit/6e1d9062f61bb4603b15ab4a9ccd90c9a46b75d7))

# [0.6.0](https://github.com/constructive-io/makage/compare/makage@0.5.1...makage@0.6.0) (2026-08-07)

### Features

- **deps:** sibling-repo dependency updates ([5bbad7b](https://github.com/constructive-io/makage/commit/5bbad7b24b36a4a1e7f96caa1f92c78a61ae6718))

## [0.5.1](https://github.com/constructive-io/makage/compare/makage@0.5.0...makage@0.5.1) (2026-07-22)

### Bug Fixes

- **update-deps:** pick highest version when source workspace has duplicate package names ([ad971ea](https://github.com/constructive-io/makage/commit/ad971ea9f601375b4ece2b6f4e43f345f67b926d))

# [0.5.0](https://github.com/constructive-io/makage/compare/makage@0.4.0...makage@0.5.0) (2026-07-21)

### Features

- **update-deps:** apply dependency updates to package.json by default ([eacc922](https://github.com/constructive-io/makage/commit/eacc9223e2a7663e932f702795705ff03c2601dc))

# [0.4.0](https://github.com/constructive-io/makage/compare/makage@0.3.1...makage@0.4.0) (2026-06-28)

### Features

- add check-publish command to detect workspace: protocol leaks ([616f8e1](https://github.com/constructive-io/makage/commit/616f8e1277bf6de249ff0e0b810375b1f4323bbc))

## [0.3.1](https://github.com/constructive-io/makage/compare/makage@0.3.0...makage@0.3.1) (2026-05-29)

**Note:** Version bump only for package makage

# [0.3.0](https://github.com/hyperweb-io/makage/compare/makage@0.2.0...makage@0.3.0) (2026-03-18)

### Features

- scan all package.json files in non-workspace target repos ([5bc5a24](https://github.com/hyperweb-io/makage/commit/5bc5a24fc5c5e1e141a726d6d3cd04c5408ddd0e))

# [0.2.0](https://github.com/hyperweb-io/makage/compare/makage@0.1.12...makage@0.2.0) (2026-03-17)

### Features

- add update-deps command for cross-repo dependency sync ([0d51d4c](https://github.com/hyperweb-io/makage/commit/0d51d4c104489b761074d1e7a37104b2d418793e))

## [0.1.12](https://github.com/hyperweb-io/makage/compare/makage@0.1.11...makage@0.1.12) (2026-02-08)

### Bug Fixes

- add maxRetries to fs.rm in clean to handle ENOTEMPTY race conditions ([2315396](https://github.com/hyperweb-io/makage/commit/2315396cb6fd4e451b7db831f911bcfca2cba2e7))

## [0.1.11](https://github.com/hyperweb-io/makage/compare/makage@0.1.10...makage@0.1.11) (2026-02-07)

### Bug Fixes

- resolve LICENSE and FOOTER.md from workspace root instead of hardcoded ../../ ([d4a7dba](https://github.com/hyperweb-io/makage/commit/d4a7dbadbb76d6434e77f97aa5d90396de823fc2))

## [0.1.10](https://github.com/hyperweb-io/makage/compare/makage@0.1.9...makage@0.1.10) (2026-01-02)

**Note:** Version bump only for package makage

## [0.1.9](https://github.com/hyperweb-io/makage/compare/makage@0.1.8...makage@0.1.9) (2025-12-17)

**Note:** Version bump only for package makage

## [0.1.8](https://github.com/hyperweb-io/makage/compare/makage@0.1.7...makage@0.1.8) (2025-11-28)

**Note:** Version bump only for package makage

## [0.1.7](https://github.com/hyperweb-io/makage/compare/makage@0.1.6...makage@0.1.7) (2025-11-27)

**Note:** Version bump only for package makage

## [0.1.6](https://github.com/hyperweb-io/makage/compare/makage@0.1.5...makage@0.1.6) (2025-11-25)

**Note:** Version bump only for package makage

## [0.1.5](https://github.com/hyperweb-io/makage/compare/makage@0.1.4...makage@0.1.5) (2025-11-24)

**Note:** Version bump only for package makage

## [0.1.4](https://github.com/hyperweb-io/makage/compare/makage@0.1.3...makage@0.1.4) (2025-11-24)

**Note:** Version bump only for package makage

## [0.1.3](https://github.com/hyperweb-io/makage/compare/makage@0.1.2...makage@0.1.3) (2025-11-23)

**Note:** Version bump only for package makage

## [0.1.2](https://github.com/hyperweb-io/makage/compare/makage@0.1.1...makage@0.1.2) (2025-11-23)

**Note:** Version bump only for package makage

## 0.1.1 (2025-11-23)

**Note:** Version bump only for package makage

# Changelog

## 0.1.0 - 2024-11-22

### Added

- Initial release
- `makage clean` command for cross-platform directory removal
- `makage copy` command with `--flat` option
- `makage readme-footer` command for concatenating README with footer
- `makage assets` command for common asset copying
- `makage build-ts` command for TypeScript compilation
- Zero dependencies - uses only Node.js built-in modules

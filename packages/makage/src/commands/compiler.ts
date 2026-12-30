import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  findTs5DefaultReliantOmissions,
  findTs7IncompatibleOptions,
  ResolvedTsconfig,
} from './tsconfig';

export type CompilerMode = 'auto' | 'ts7' | 'tsc';

export interface ResolvedCompiler {
  kind: 'ts7' | 'tsc';
  /** Executable path (or `process.execPath` when running JS `bin/tsc` directly). */
  cmd: string;
  /** Prefix arguments inserted before compiler flags (e.g. `[tscJsPath]` for Node-hosted JS `tsc`). */
  argsPrefix: string[];
  /** Whether `spawn` must invoke a shell (only true for bare `'tsc'` on Windows PATH). */
  useShell: boolean;
  /** Whether the resolved compiler is known to support `--noCheck` (TS >= 5.6 or TS 7). */
  supportsNoCheck: boolean;
  /** Reason if `auto` fell back to workspace `tsc`. */
  fallbackReason?: string;
}

export interface WorkspaceTypescriptInfo {
  /** Direct JS entrypoint (`.../typescript/bin/tsc`) when `typescript@<7` is installed locally. */
  jsBin: string | null;
  /** `.bin/tsc` path or bare `'tsc'` fallback. */
  bin: string;
  version: string | null;
  major: number | null;
  /** Direct native Go executable when workspace itself has `typescript@>=7`. */
  nativeExe: string | null;
  supportsNoCheck: boolean;
}

function normalizeWinLongPath(exePath: string): string {
  if (
    process.platform === 'win32' &&
    exePath.length >= 248 &&
    !exePath.startsWith('\\\\?\\')
  ) {
    return `\\\\?\\${exePath}`;
  }
  return exePath;
}

/**
 * Resolve the current module file path safely in both CJS (`dist/`) and ESM (`dist/esm/`)
 * without using `import.meta.url` syntax (which cannot compile under `module: commonjs`).
 */
export function getModuleFilename(): string {
  if (typeof __filename === 'string') {
    return __filename;
  }
  const stack = new Error().stack ?? '';
  for (const line of stack.split('\n')) {
    const match = line.match(/file:\/\/.+?(?=:\d+:\d+\)?$)/);
    if (match) {
      try {
        return fileURLToPath(match[0]);
      } catch {
        // continue scanning
      }
    }
  }
  return path.resolve(process.argv[1] || process.cwd());
}

/**
 * Given a path to a TypeScript 7.x `package.json`, resolve the platform-native `tsc`
 * executable directly. Returns `null` if the platform binary is absent (never returns
 * the extensionless Node `bin/tsc` wrapper shim, which breaks direct Windows spawns
 * and would short-circuit makage's own bundled TS 7 binary).
 */
export function resolveNativeExeFromTs7PackageJson(tsPkgJsonPath: string): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(tsPkgJsonPath, 'utf8'));
    const major = parseMajorVersion(pkg.version);
    if (major === null || major < 7) return null;

    const platformPkg = `@typescript/typescript-${process.platform}-${process.arch}`;
    const reqFromTs = createRequire(tsPkgJsonPath);
    const platPkgJson = reqFromTs.resolve(`${platformPkg}/package.json`);
    const exeName = process.platform === 'win32' ? 'tsc.exe' : 'tsc';
    const exePath = normalizeWinLongPath(path.join(path.dirname(platPkgJson), 'lib', exeName));
    if (fs.existsSync(exePath) && fs.statSync(exePath).isFile()) {
      return exePath;
    }
  } catch {
    // Platform optionalDependency not installed
  }
  return null;
}

/**
 * Resolve makage's bundled TypeScript 7 platform-native `tsc` executable directly
 * from `@typescript/typescript-<platform>-<arch>` optionalDependencies.
 *
 * Depending directly on the platform packages (which carry no `bin` entry and no
 * JS `typescript` module) guarantees zero `node_modules/.bin/tsc` shadowing and
 * zero conflict with consumer `typescript@5/6` used by ts-jest or eslint.
 */
export function resolveBundledTs7Binary(): string | null {
  try {
    const req = createRequire(getModuleFilename());
    const platformPkg = `@typescript/typescript-${process.platform}-${process.arch}`;
    const platPkgJson = req.resolve(`${platformPkg}/package.json`);
    const exeName = process.platform === 'win32' ? 'tsc.exe' : 'tsc';
    const exePath = normalizeWinLongPath(path.join(path.dirname(platPkgJson), 'lib', exeName));
    if (fs.existsSync(exePath) && fs.statSync(exePath).isFile()) {
      return exePath;
    }
  } catch {
    // Platform optionalDependency not installed (e.g. unsupported OS/CPU or --no-optional)
  }
  return null;
}

export function parseMajorVersion(version: unknown): number | null {
  if (typeof version !== 'string') return null;
  const match = version.match(/^(\d+)/);
  return match ? Number(match[1]) : null;
}

export function parseSemverMajorMinor(version: unknown): { major: number; minor: number } | null {
  if (typeof version !== 'string') return null;
  const match = version.match(/^(\d+)\.(\d+)/);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

function isBoundaryDir(dir: string): boolean {
  return (
    fs.existsSync(path.join(dir, 'pnpm-workspace.yaml')) ||
    fs.existsSync(path.join(dir, 'lerna.json')) ||
    fs.existsSync(path.join(dir, '.git'))
  );
}

/**
 * Inspect the consumer workspace's installed `typescript` package (stopping at workspace/.git
 * boundaries so stray ancestor `~/node_modules` cannot hijack version detection).
 */
export function findWorkspaceTypescriptInfo(cwd: string): WorkspaceTypescriptInfo {
  let dir = path.resolve(cwd);
  let binPath = 'tsc';
  let tsPkgJson: string | null = null;

  while (true) {
    const candidatePkg = path.join(dir, 'node_modules', 'typescript', 'package.json');
    const candidateBin = path.join(
      dir,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
    );

    if (!tsPkgJson && fs.existsSync(candidatePkg)) {
      tsPkgJson = candidatePkg;
      if (fs.existsSync(candidateBin)) {
        binPath = candidateBin;
      }
      break;
    }

    if (binPath === 'tsc' && fs.existsSync(candidateBin)) {
      binPath = candidateBin;
    }

    if (isBoundaryDir(dir)) break;

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  let version: string | null = null;
  let major: number | null = null;
  let nativeExe: string | null = null;
  let jsBin: string | null = null;
  let supportsNoCheck = false;

  if (tsPkgJson) {
    try {
      const pkg = JSON.parse(fs.readFileSync(tsPkgJson, 'utf8'));
      version = typeof pkg.version === 'string' ? pkg.version : null;
      const parsed = parseSemverMajorMinor(version);
      if (parsed) {
        major = parsed.major;
        supportsNoCheck = parsed.major > 5 || (parsed.major === 5 && parsed.minor >= 6);
        if (parsed.major >= 7) {
          nativeExe = resolveNativeExeFromTs7PackageJson(tsPkgJson);
        } else {
          const candidateJs = path.join(path.dirname(tsPkgJson), 'bin', 'tsc');
          if (fs.existsSync(candidateJs)) {
            jsBin = candidateJs;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return { jsBin, bin: binPath, version, major, nativeExe, supportsNoCheck };
}

function buildWorkspaceTscTarget(
  workspaceTs: WorkspaceTypescriptInfo,
  fallbackReason?: string
): ResolvedCompiler {
  if (workspaceTs.nativeExe) {
    return {
      kind: 'tsc',
      cmd: workspaceTs.nativeExe,
      argsPrefix: [],
      useShell: false,
      supportsNoCheck: true,
      fallbackReason,
    };
  }

  // Prefer spawning Node directly with `typescript/bin/tsc` over `.bin/tsc.cmd` + cmd.exe:
  // avoids Windows spaces-in-path quoting issues, CVE-2024-27980 EINVAL, and shell overhead.
  if (workspaceTs.jsBin) {
    return {
      kind: 'tsc',
      cmd: process.execPath,
      argsPrefix: [workspaceTs.jsBin],
      useShell: false,
      supportsNoCheck: workspaceTs.supportsNoCheck,
      fallbackReason,
    };
  }

  return {
    kind: 'tsc',
    cmd: workspaceTs.bin,
    argsPrefix: [],
    useShell: process.platform === 'win32',
    supportsNoCheck: workspaceTs.supportsNoCheck,
    fallbackReason,
  };
}

function packageIsEsmType(cwd: string): boolean {
  const pkgPath = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.type === 'module';
  } catch {
    return false;
  }
}

export function resolveCompiler(
  mode: CompilerMode,
  cwd: string,
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null,
  hasEsmConfig: boolean = esmConfig !== null
): ResolvedCompiler {
  const workspaceTs = findWorkspaceTypescriptInfo(cwd);

  if (mode === 'tsc') {
    return buildWorkspaceTscTarget(workspaceTs);
  }

  const ts7Exe = workspaceTs.nativeExe ?? resolveBundledTs7Binary();

  if (mode === 'ts7') {
    if (!ts7Exe) {
      throw new Error(
        'Native TypeScript 7 compiler requested (--compiler ts7) but could not be resolved'
      );
    }
    return {
      kind: 'ts7',
      cmd: ts7Exe,
      argsPrefix: [],
      useShell: false,
      supportsNoCheck: true,
    };
  }

  // mode === 'auto'
  if (!ts7Exe) {
    return buildWorkspaceTscTarget(
      workspaceTs,
      'native TypeScript 7 binary unavailable on this platform'
    );
  }

  // Fail-safe: if any config is missing/unparseable or had unresolved `extends`, do not guess TS 7 compatibility
  if (!cjsConfig) {
    return buildWorkspaceTscTarget(workspaceTs, 'unable to parse tsconfig.json');
  }
  if (hasEsmConfig && !esmConfig) {
    return buildWorkspaceTscTarget(workspaceTs, 'unable to parse tsconfig.esm.json');
  }
  if (cjsConfig.hasUnresolvedExtends || esmConfig?.hasUnresolvedExtends) {
    return buildWorkspaceTscTarget(
      workspaceTs,
      'tsconfig extends target could not be statically resolved'
    );
  }

  const configs: [ResolvedTsconfig, boolean][] = [[cjsConfig, true]];
  if (esmConfig) configs.push([esmConfig, false]);

  // 1. Check explicitly removed TS 5/6 options (TS5108 / TS5107 / TS5110)
  const incompat: string[] = [];
  for (const [cfg] of configs) {
    for (const issue of findTs7IncompatibleOptions(cfg.compilerOptions)) {
      if (!incompat.includes(issue)) incompat.push(issue);
    }
  }
  if (incompat.length > 0) {
    return buildWorkspaceTscTarget(
      workspaceTs,
      `tsconfig uses TS 5/6 option(s) removed in TS 7 (${incompat.join(', ')})`
    );
  }

  // 2. CJS-first guard (all TS versions): never allow primary CJS build to omit `module`
  //    in a non-ESM package, because TS 7 defaults `module` to `esnext` instead of `commonjs`!
  if (cjsConfig.compilerOptions.module === undefined && !packageIsEsmType(cwd)) {
    return buildWorkspaceTscTarget(
      workspaceTs,
      'tsconfig.json omits module (TS 7 defaults to esnext instead of commonjs)'
    );
  }

  // 3. TS 5.x workspace guard: if the workspace uses TypeScript < 6 (or version is unknown),
  //    fall back whenever tsconfig relies on TS 5 defaults that flipped in TS 6/7.
  const isLegacyOrUnknownTs = workspaceTs.major === null || workspaceTs.major < 6;
  if (isLegacyOrUnknownTs) {
    const omissions: string[] = [];
    for (const [cfg, isPrimaryCjs] of configs) {
      for (const o of findTs5DefaultReliantOmissions(cfg.compilerOptions, isPrimaryCjs)) {
        if (!omissions.includes(o)) omissions.push(o);
      }
    }
    if (omissions.length > 0) {
      return buildWorkspaceTscTarget(
        workspaceTs,
        `workspace TypeScript ${workspaceTs.version ?? 'unknown'} relies on TS 5 defaults (${omissions.join(', ')})`
      );
    }
  }

  return {
    kind: 'ts7',
    cmd: ts7Exe,
    argsPrefix: [],
    useShell: false,
    supportsNoCheck: true,
  };
}

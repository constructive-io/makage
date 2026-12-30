import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export interface RawTsconfig {
  extends?: string | string[];
  compilerOptions?: Record<string, any>;
  files?: string[];
  include?: string[];
  exclude?: string[];
}

export interface ResolvedTsconfig {
  configPath: string;
  configFiles: string[];
  compilerOptions: Record<string, any>;
  ownCompilerOptions: Record<string, any>;
  /** Effective resolved output paths (rebased to the declaring tsconfig's directory). */
  resolvedOutDir?: string;
  resolvedDeclarationDir?: string;
  resolvedTsBuildInfoFile?: string;
  /** Effective inherited file selection arrays (child replaces parent when specified). */
  effectiveFiles?: string[];
  effectiveInclude?: string[];
  effectiveExclude?: string[];
  ownFiles?: string[];
  ownInclude?: string[];
  ownExclude?: string[];
  /** True when any `extends` target could not be resolved or parsed. */
  hasUnresolvedExtends: boolean;
}

/**
 * Strip UTF-8 BOM, single-line (//), multi-line (/* ... *\/) comments, and
 * trailing commas from JSONC (tsconfig.json) while preserving string literals.
 */
export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  const input = raw.replace(/^\uFEFF/, '');
  let out = '';
  let i = 0;
  const len = input.length;
  let inString = false;

  while (i < len) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < len) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && input[i] !== '\n' && input[i] !== '\r') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Remove trailing commas outside of string literals
  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && j + 1 < out.length) {
        cleaned += out[j + 1];
        j++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

export function readTsconfigFile(filePath: string): RawTsconfig | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const stripped = stripJsonCommentsAndTrailingCommas(raw);
    const parsed = JSON.parse(stripped);
    return parsed && typeof parsed === 'object' ? (parsed as RawTsconfig) : null;
  } catch {
    return null;
  }
}

function expandConfigDir(value: string, configDir: string): string {
  return value.replace(/\$\{configDir\}/g, configDir);
}

function resolvePathOption(
  rawValue: unknown,
  declaringFile: string,
  leafConfigDir: string
): string | undefined {
  if (typeof rawValue !== 'string' || rawValue.length === 0) return undefined;
  const expanded = expandConfigDir(rawValue, leafConfigDir);
  return path.resolve(path.dirname(declaringFile), expanded);
}

function resolveExtendsPath(
  fromFile: string,
  ext: string,
  leafConfigDir: string
): string | null {
  const expanded = expandConfigDir(ext, leafConfigDir);
  const baseDir = path.dirname(fromFile);
  if (expanded.startsWith('.') || path.isAbsolute(expanded)) {
    const candidates = [
      path.resolve(baseDir, expanded),
      path.resolve(baseDir, `${expanded}.json`),
      path.resolve(baseDir, expanded, 'tsconfig.json'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  }

  try {
    const req = createRequire(fromFile);
    // Support package.json#tsconfig (TypeScript 5+ package extends)
    try {
      const pkgJsonPath = req.resolve(`${expanded}/package.json`);
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      if (typeof pkg.tsconfig === 'string') {
        const target = path.resolve(path.dirname(pkgJsonPath), pkg.tsconfig);
        if (fs.existsSync(target) && fs.statSync(target).isFile()) return target;
      }
    } catch {
      // fall through to direct spec resolution
    }

    for (const spec of [expanded, `${expanded}.json`, `${expanded}/tsconfig.json`]) {
      try {
        return req.resolve(spec);
      } catch {
        // try next
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function resolveTsconfig(
  tsconfigPath: string,
  cwd: string = process.cwd()
): ResolvedTsconfig | null {
  const fullPath = path.resolve(cwd, tsconfigPath);
  const leafConfigDir = path.dirname(fullPath);
  const visited = new Set<string>();
  const configFiles: string[] = [];
  let hasUnresolvedExtends = false;

  interface MergedState {
    compilerOptions: Record<string, any>;
    raw: RawTsconfig;
    resolvedOutDir?: string;
    resolvedDeclarationDir?: string;
    resolvedTsBuildInfoFile?: string;
    effectiveFiles?: string[];
    effectiveInclude?: string[];
    effectiveExclude?: string[];
  }

  function loadMerged(filePath: string): MergedState | null {
    const normalized = path.resolve(filePath);
    if (visited.has(normalized)) return null;
    visited.add(normalized);

    const raw = readTsconfigFile(normalized);
    if (!raw) return null;

    let mergedOpts: Record<string, any> = {};
    let resolvedOutDir: string | undefined;
    let resolvedDeclarationDir: string | undefined;
    let resolvedTsBuildInfoFile: string | undefined;
    let effectiveFiles: string[] | undefined;
    let effectiveInclude: string[] | undefined;
    let effectiveExclude: string[] | undefined;

    if (raw.extends) {
      const parents = Array.isArray(raw.extends) ? raw.extends : [raw.extends];
      for (const ext of parents) {
        const parentPath = resolveExtendsPath(normalized, ext, leafConfigDir);
        if (!parentPath) {
          hasUnresolvedExtends = true;
          continue;
        }
        const parent = loadMerged(parentPath);
        if (!parent) {
          if (!visited.has(path.resolve(parentPath))) {
            hasUnresolvedExtends = true;
          }
          continue;
        }
        mergedOpts = { ...mergedOpts, ...parent.compilerOptions };
        if (parent.resolvedOutDir !== undefined) resolvedOutDir = parent.resolvedOutDir;
        if (parent.resolvedDeclarationDir !== undefined) {
          resolvedDeclarationDir = parent.resolvedDeclarationDir;
        }
        if (parent.resolvedTsBuildInfoFile !== undefined) {
          resolvedTsBuildInfoFile = parent.resolvedTsBuildInfoFile;
        }
        if (parent.effectiveFiles !== undefined) effectiveFiles = parent.effectiveFiles;
        if (parent.effectiveInclude !== undefined) effectiveInclude = parent.effectiveInclude;
        if (parent.effectiveExclude !== undefined) effectiveExclude = parent.effectiveExclude;
      }
    }

    configFiles.push(normalized);
    const ownOpts = raw.compilerOptions || {};
    mergedOpts = { ...mergedOpts, ...ownOpts };

    if (ownOpts.outDir !== undefined) {
      resolvedOutDir = resolvePathOption(ownOpts.outDir, normalized, leafConfigDir);
    }
    if (ownOpts.declarationDir !== undefined) {
      resolvedDeclarationDir = resolvePathOption(ownOpts.declarationDir, normalized, leafConfigDir);
    }
    if (ownOpts.tsBuildInfoFile !== undefined) {
      resolvedTsBuildInfoFile = resolvePathOption(ownOpts.tsBuildInfoFile, normalized, leafConfigDir);
    }

    if (raw.files !== undefined) effectiveFiles = raw.files;
    if (raw.include !== undefined) effectiveInclude = raw.include;
    if (raw.exclude !== undefined) effectiveExclude = raw.exclude;

    return {
      compilerOptions: mergedOpts,
      raw,
      resolvedOutDir,
      resolvedDeclarationDir,
      resolvedTsBuildInfoFile,
      effectiveFiles,
      effectiveInclude,
      effectiveExclude,
    };
  }

  const result = loadMerged(fullPath);
  if (!result) return null;

  return {
    configPath: fullPath,
    configFiles,
    compilerOptions: result.compilerOptions,
    ownCompilerOptions: result.raw.compilerOptions || {},
    resolvedOutDir: result.resolvedOutDir,
    resolvedDeclarationDir: result.resolvedDeclarationDir,
    resolvedTsBuildInfoFile: result.resolvedTsBuildInfoFile,
    effectiveFiles: result.effectiveFiles,
    effectiveInclude: result.effectiveInclude,
    effectiveExclude: result.effectiveExclude,
    ownFiles: result.raw.files,
    ownInclude: result.raw.include,
    ownExclude: result.raw.exclude,
    hasUnresolvedExtends,
  };
}

const REMOVED_MODULE_RESOLUTIONS = new Set(['node', 'node10', 'classic']);
const REMOVED_TARGETS = new Set(['es3', 'es5']);
const REMOVED_MODULES = new Set(['amd', 'umd', 'system', 'none']);
const NODE_MODULE_RESOLUTIONS = new Set(['node16', 'nodenext']);
const NODE_COMPAT_MODULES = new Set(['node16', 'node18', 'node20', 'nodenext']);
const REMOVED_FLAGS = [
  'baseUrl',
  'outFile',
  'out',
  'downlevelIteration',
  'importsNotUsedAsValues',
  'preserveValueImports',
  'keyofStringsOnly',
  'suppressExcessPropertyErrors',
  'suppressImplicitAnyIndexErrors',
  'noImplicitUseStrict',
  'noStrictGenericChecks',
  'charset',
  'prepend',
];

const REMOVED_FALSE_FLAGS = [
  'esModuleInterop',
  'allowSyntheticDefaultImports',
  'alwaysStrict',
];

/**
 * Detect compilerOptions that TypeScript 7 (native) removed (TS5108 / TS5107 / TS5110)
 * so `auto` mode can fall back cleanly to the workspace's TypeScript 5/6 `tsc`.
 */
export function findTs7IncompatibleOptions(
  compilerOptions: Record<string, any>
): string[] {
  const issues: string[] = [];

  if (typeof compilerOptions.moduleResolution === 'string') {
    const mr = compilerOptions.moduleResolution.toLowerCase();
    if (REMOVED_MODULE_RESOLUTIONS.has(mr)) {
      issues.push(`moduleResolution=${compilerOptions.moduleResolution}`);
    } else if (
      NODE_MODULE_RESOLUTIONS.has(mr) &&
      typeof compilerOptions.module === 'string' &&
      !NODE_COMPAT_MODULES.has(compilerOptions.module.toLowerCase())
    ) {
      issues.push(
        `module=${compilerOptions.module} with moduleResolution=${compilerOptions.moduleResolution}`
      );
    }
  }

  if (typeof compilerOptions.target === 'string') {
    const t = compilerOptions.target.toLowerCase();
    if (REMOVED_TARGETS.has(t)) {
      issues.push(`target=${compilerOptions.target}`);
    }
  }

  if (typeof compilerOptions.module === 'string') {
    const m = compilerOptions.module.toLowerCase();
    if (REMOVED_MODULES.has(m)) {
      issues.push(`module=${compilerOptions.module}`);
    }
  }

  for (const flag of REMOVED_FLAGS) {
    if (compilerOptions[flag] !== undefined) {
      issues.push(flag);
    }
  }

  for (const flag of REMOVED_FALSE_FLAGS) {
    if (compilerOptions[flag] === false) {
      issues.push(`${flag}=false`);
    }
  }

  return issues;
}

/**
 * Detect omitted compilerOptions whose defaults changed incompatibly between TS 5.x and TS 6/7
 * (e.g. `module` defaulting to `esnext` instead of `commonjs`, `rootDir` defaulting to `.`,
 * `types` defaulting to `[]`, `strict` defaulting to `true`).
 */
export function findTs5DefaultReliantOmissions(
  compilerOptions: Record<string, any>,
  isPrimaryCjs: boolean
): string[] {
  const omissions: string[] = [];

  if (compilerOptions.module === undefined) {
    omissions.push(isPrimaryCjs ? 'omitted module (TS 7 defaults to esnext)' : 'omitted module');
  }

  if (
    compilerOptions.rootDir === undefined &&
    (compilerOptions.outDir !== undefined || compilerOptions.declarationDir !== undefined) &&
    compilerOptions.noEmit !== true &&
    compilerOptions.composite !== true
  ) {
    omissions.push('omitted rootDir');
  }

  if (compilerOptions.types === undefined) {
    omissions.push('omitted types (TS 7 defaults to [])');
  }

  if (compilerOptions.strict === undefined) {
    omissions.push('omitted strict (TS 7 defaults to true)');
  }

  return omissions;
}

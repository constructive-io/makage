import { ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { CompilerMode, resolveCompiler, ResolvedCompiler } from './compiler';
import { ResolvedTsconfig, resolveTsconfig } from './tsconfig';

export interface BuildTsOptions {
  isDev: boolean;
  compiler: CompilerMode;
  sequential: boolean;
  esmDeclarations: boolean;
  esmCheck: boolean;
}

export function parseBuildTsArgs(args: string[]): BuildTsOptions {
  let isDev = false;
  let compiler: CompilerMode = parseCompilerEnv(process.env.MAKAGE_COMPILER);
  let sequential =
    process.env.MAKAGE_SEQUENTIAL === '1' || process.env.MAKAGE_SEQUENTIAL === 'true';
  let esmDeclarations = false;
  let esmCheck = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dev') {
      isDev = true;
    } else if (arg === '--sequential') {
      sequential = true;
    } else if (arg === '--esm-declarations') {
      esmDeclarations = true;
    } else if (arg === '--esm-check') {
      esmCheck = true;
    } else if (arg === '--compiler') {
      const next = args[++i];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --compiler. Expected: auto | ts7 | tsc');
      }
      compiler = parseCompilerValue(next);
    } else if (arg.startsWith('--compiler=')) {
      compiler = parseCompilerValue(arg.slice('--compiler='.length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { isDev, compiler, sequential, esmDeclarations, esmCheck };
}

function parseCompilerEnv(val: string | undefined): CompilerMode {
  if (!val) return 'auto';
  return parseCompilerValue(val);
}

function parseCompilerValue(val: string): CompilerMode {
  if (val === 'auto' || val === 'ts7' || val === 'tsc') return val;
  throw new Error(`Invalid --compiler value "${val}". Expected: auto | ts7 | tsc`);
}

interface SpawnResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  output: string;
}

function runCompiler(
  compiler: ResolvedCompiler,
  args: string[],
  buffered: boolean,
  activeChildren: Set<ChildProcess>
): { child: ChildProcess; promise: Promise<SpawnResult> } {
  const fullArgs = [...compiler.argsPrefix, ...args];
  const cmd =
    compiler.useShell && /\s/.test(compiler.cmd) ? `"${compiler.cmd}"` : compiler.cmd;

  const child = spawn(cmd, fullArgs, {
    stdio: buffered ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    shell: compiler.useShell,
  });

  activeChildren.add(child);

  const chunks: Buffer[] = [];
  if (buffered) {
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    child.stderr?.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  }

  const promise = new Promise<SpawnResult>((res, rej) => {
    let settled = false;
    child.on('error', (err) => {
      activeChildren.delete(child);
      if (!settled) {
        settled = true;
        rej(err);
      }
    });
    // Wait for `close` (not `exit`) so buffered stdout/stderr pipes fully drain
    child.on('close', (code, signal) => {
      activeChildren.delete(child);
      if (!settled) {
        settled = true;
        res({
          code,
          signal,
          output: chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : '',
        });
      }
    });
  });

  return { child, promise };
}

function formatFailure(compiler: ResolvedCompiler, args: string[], res: SpawnResult): string {
  const invocation = [compiler.cmd, ...compiler.argsPrefix, ...args].join(' ');
  if (res.signal) {
    return `${invocation} killed by signal ${res.signal}`;
  }
  return `${invocation} exited with code ${res.code ?? 1}`;
}

function getEsmSubpathPrefix(
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null
): string {
  if (cjsConfig?.resolvedOutDir && esmConfig?.resolvedOutDir) {
    const rel = path.relative(cjsConfig.resolvedOutDir, esmConfig.resolvedOutDir);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    }
  }
  return 'esm';
}

function exportsRequiresEsmDts(node: unknown, esmPrefix: string): boolean {
  if (!node || typeof node !== 'object') return false;
  const obj = node as Record<string, unknown>;

  // If this condition object directly targets `./<esmPrefix>/...` without a sibling root `types`
  // override, TypeScript's node16/nodenext/bundler resolver expects companion `.d.ts` in `<esmPrefix>/`.
  const hasNonEsmTypes =
    typeof obj.types === 'string' && !obj.types.includes(`${esmPrefix}/`);

  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      const normalized = val.replace(/^\.\//, '');
      const targetsEsm =
        normalized.startsWith(`${esmPrefix}/`) || normalized.startsWith(`dist/${esmPrefix}/`);
      if (targetsEsm) {
        if (key === 'types' || /\.d\.[cm]?ts$/.test(normalized)) {
          return true;
        }
        if (!hasNonEsmTypes && (key === 'import' || key === 'module' || key === 'default')) {
          return true;
        }
      }
    } else if (val && typeof val === 'object') {
      if (exportsRequiresEsmDts(val, esmPrefix)) return true;
    }
  }
  return false;
}

function packageRequiresEsmDts(
  cwd: string,
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null
): boolean {
  const pkgPath = path.resolve(cwd, 'package.json');
  if (!existsSync(pkgPath)) return false;
  try {
    const raw = readFileSync(pkgPath, 'utf8');
    const esmPrefix = getEsmSubpathPrefix(cjsConfig, esmConfig);
    const escaped = esmPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`${escaped}\\/[^"]+\\.d\\.[cm]?ts`).test(raw)) {
      return true;
    }
    const pkg = JSON.parse(raw);
    if (pkg.exports && exportsRequiresEsmDts(pkg.exports, esmPrefix)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Determine whether the secondary ESM emit should preserve `.d.ts` emission.
 * Respects CJS-first convention (`types: "index.d.ts"` from CJS pass) while preserving
 * ESM `.d.ts` whenever explicitly requested by `tsconfig.esm.json`, `package.json#exports`,
 * `composite`/`declarationDir`/`emitDeclarationOnly`, or CLI flag.
 */
export function shouldEmitEsmDeclarations(
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null,
  cwd: string,
  forceEsmDeclarations: boolean
): boolean {
  if (forceEsmDeclarations) return true;
  if (esmConfig?.ownCompilerOptions?.declaration === true) return true;
  if (esmConfig?.compilerOptions?.composite === true) return true;
  if (esmConfig?.compilerOptions?.emitDeclarationOnly === true) return true;
  if (
    esmConfig?.compilerOptions?.declarationDir !== undefined &&
    esmConfig?.ownCompilerOptions?.declaration !== false
  ) {
    return true;
  }
  if (
    esmConfig?.ownCompilerOptions?.declaration !== false &&
    packageRequiresEsmDts(cwd, cjsConfig, esmConfig)
  ) {
    return true;
  }
  return false;
}

const STRICT_NODE_RESOLUTIONS = new Set(['node16', 'nodenext']);

/**
 * Determine whether the secondary ESM pass can safely pass `--noCheck` because
 * the primary CJS pass already type-checks the exact same source file set and type environment.
 */
export function canSkipEsmTypecheck(
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null,
  compilerSupportsNoCheck: boolean,
  forceEsmCheck: boolean
): boolean {
  if (forceEsmCheck || !compilerSupportsNoCheck) return false;
  if (!cjsConfig || !esmConfig) return false;

  // Compare effective inherited file sets (files, include, exclude)
  if (JSON.stringify(esmConfig.effectiveFiles) !== JSON.stringify(cjsConfig.effectiveFiles)) {
    return false;
  }
  if (JSON.stringify(esmConfig.effectiveInclude) !== JSON.stringify(cjsConfig.effectiveInclude)) {
    return false;
  }
  if (JSON.stringify(esmConfig.effectiveExclude) !== JSON.stringify(cjsConfig.effectiveExclude)) {
    return false;
  }

  // Compare type environment options that could introduce ESM-only diagnostics
  for (const key of ['types', 'lib', 'jsx'] as const) {
    if (
      JSON.stringify(esmConfig.compilerOptions[key]) !==
      JSON.stringify(cjsConfig.compilerOptions[key])
    ) {
      return false;
    }
  }

  // Do not skip checking if ESM switches to a stricter node16/nodenext moduleResolution than CJS
  const cjsMr = String(cjsConfig.compilerOptions.moduleResolution || '').toLowerCase();
  const esmMr = String(esmConfig.compilerOptions.moduleResolution || '').toLowerCase();
  if (STRICT_NODE_RESOLUTIONS.has(esmMr) && !STRICT_NODE_RESOLUTIONS.has(cjsMr)) {
    return false;
  }

  return true;
}

/**
 * Check whether CJS and ESM compiler passes share any output path (`outDir`, `declarationDir`,
 * or `tsBuildInfoFile`) where parallel execution would cause write collisions.
 */
export function hasParallelOutputCollision(
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null,
  emitEsmDts: boolean
): string | null {
  if (!cjsConfig || !esmConfig) return 'unresolved tsconfig output directories';

  if (!cjsConfig.resolvedOutDir || !esmConfig.resolvedOutDir) {
    return 'omitted outDir in tsconfig';
  }
  if (cjsConfig.resolvedOutDir === esmConfig.resolvedOutDir) {
    return `identical outDir (${cjsConfig.resolvedOutDir})`;
  }
  if (
    emitEsmDts &&
    cjsConfig.resolvedDeclarationDir &&
    esmConfig.resolvedDeclarationDir &&
    cjsConfig.resolvedDeclarationDir === esmConfig.resolvedDeclarationDir
  ) {
    return `identical declarationDir (${cjsConfig.resolvedDeclarationDir})`;
  }
  if (
    cjsConfig.resolvedTsBuildInfoFile &&
    esmConfig.resolvedTsBuildInfoFile &&
    cjsConfig.resolvedTsBuildInfoFile === esmConfig.resolvedTsBuildInfoFile
  ) {
    return `identical tsBuildInfoFile (${cjsConfig.resolvedTsBuildInfoFile})`;
  }
  return null;
}

function canUseDeclarationMap(config: ResolvedTsconfig | null): boolean {
  if (!config) return false;
  return (
    config.compilerOptions.declaration === true || config.compilerOptions.composite === true
  );
}

export interface BuildPlan {
  cjsArgs: string[];
  esmArgs: string[] | null;
  emitEsmDts: boolean;
  /** Non-null when CJS and ESM output paths overlap and parallel execution must be disabled. */
  collisionReason: string | null;
}

export function computeBuildPlan(
  cwd: string,
  opts: BuildTsOptions,
  cjsConfig: ResolvedTsconfig | null,
  esmConfig: ResolvedTsconfig | null,
  hasEsmConfig: boolean,
  compilerSupportsNoCheck: boolean
): BuildPlan {
  const cjsArgs: string[] = ['-p', 'tsconfig.json'];
  if (opts.isDev && canUseDeclarationMap(cjsConfig)) {
    cjsArgs.push('--declarationMap');
  }

  if (!hasEsmConfig) {
    return { cjsArgs, esmArgs: null, emitEsmDts: false, collisionReason: null };
  }

  const esmArgs: string[] = ['-p', 'tsconfig.esm.json'];
  const emitEsmDts = shouldEmitEsmDeclarations(cjsConfig, esmConfig, cwd, opts.esmDeclarations);
  const skipCheck = canSkipEsmTypecheck(
    cjsConfig,
    esmConfig,
    compilerSupportsNoCheck,
    opts.esmCheck
  );

  if (skipCheck) {
    esmArgs.push('--noCheck');
  }

  if (!emitEsmDts) {
    if (esmConfig?.compilerOptions?.declaration !== false) {
      esmArgs.push('--declaration', 'false');
    }
    if (esmConfig?.compilerOptions?.declarationMap === true) {
      esmArgs.push('--declarationMap', 'false');
    }
    if (esmConfig?.compilerOptions?.isolatedDeclarations === true) {
      esmArgs.push('--isolatedDeclarations', 'false');
    }
  } else if (opts.isDev && canUseDeclarationMap(esmConfig)) {
    esmArgs.push('--declarationMap');
  }

  // Prevent secondary --noCheck ESM pass from writing stray `.tsbuildinfo` files into dist/
  if (
    skipCheck &&
    esmConfig?.compilerOptions?.incremental === true &&
    esmConfig?.compilerOptions?.composite !== true
  ) {
    esmArgs.push('--incremental', 'false');
  }

  const collisionReason = hasParallelOutputCollision(cjsConfig, esmConfig, emitEsmDts);

  return { cjsArgs, esmArgs, emitEsmDts, collisionReason };
}

export async function runBuildTs(args: string[]) {
  const cwd = process.cwd();
  const opts = parseBuildTsArgs(args);

  const cjsConfigPath = path.resolve(cwd, 'tsconfig.json');
  if (!existsSync(cjsConfigPath)) {
    throw new Error(`tsconfig.json not found in ${cwd}`);
  }

  const cjsConfig = resolveTsconfig('tsconfig.json', cwd);
  const hasEsmConfig = existsSync(path.resolve(cwd, 'tsconfig.esm.json'));
  const esmConfig = hasEsmConfig ? resolveTsconfig('tsconfig.esm.json', cwd) : null;

  const compiler = resolveCompiler(opts.compiler, cwd, cjsConfig, esmConfig, hasEsmConfig);
  const plan = computeBuildPlan(
    cwd,
    opts,
    cjsConfig,
    esmConfig,
    hasEsmConfig,
    compiler.supportsNoCheck
  );

  const engineTag = compiler.kind === 'ts7' ? 'ts7' : 'tsc';
  const devTag = opts.isDev ? ' [dev mode]' : '';

  if (compiler.fallbackReason) {
    console.log(`[makage] using workspace tsc (${compiler.fallbackReason})`);
  }

  const activeChildren = new Set<ChildProcess>();
  const killAll = () => {
    for (const child of activeChildren) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore already-exited children
      }
    }
  };
  const onSignal = (sig: NodeJS.Signals) => {
    killAll();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    if (!plan.esmArgs) {
      console.log(`[makage] ${engineTag} (CJS)${devTag}`);
      const cjsRes = await runCompiler(compiler, plan.cjsArgs, false, activeChildren).promise;
      if (cjsRes.code !== 0) {
        throw new Error(formatFailure(compiler, plan.cjsArgs, cjsRes));
      }
      return;
    }

    const runSequentially = opts.sequential || plan.collisionReason !== null;
    if (runSequentially) {
      if (!opts.sequential && plan.collisionReason) {
        console.log(`[makage] running CJS then ESM sequentially (${plan.collisionReason})`);
      }
      console.log(`[makage] ${engineTag} (CJS)${devTag}`);
      const cjsRes = await runCompiler(compiler, plan.cjsArgs, false, activeChildren).promise;
      if (cjsRes.code !== 0) {
        throw new Error(formatFailure(compiler, plan.cjsArgs, cjsRes));
      }

      console.log(`[makage] ${engineTag} (ESM)${devTag}`);
      const esmRes = await runCompiler(compiler, plan.esmArgs, false, activeChildren).promise;
      if (esmRes.code !== 0) {
        throw new Error(formatFailure(compiler, plan.esmArgs, esmRes));
      }
      return;
    }

    // Run primary CJS (full type-check + CJS + .d.ts) and secondary ESM concurrently.
    // CJS streams directly to stdio so diagnostics stay un-interleaved; ESM output is
    // buffered and flushed on failure. If CJS fails early, terminate the doomed ESM child.
    console.log(`[makage] ${engineTag} (CJS + ESM)${devTag}`);
    const cjsHandle = runCompiler(compiler, plan.cjsArgs, false, activeChildren);
    const esmHandle = runCompiler(compiler, plan.esmArgs, true, activeChildren);

    let cjsFailed = false;
    const cjsWatched = cjsHandle.promise.then((res) => {
      if (res.code !== 0) {
        cjsFailed = true;
        try {
          esmHandle.child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
      return res;
    });

    const [cjsSettled, esmSettled] = await Promise.allSettled([cjsWatched, esmHandle.promise]);

    if (cjsSettled.status === 'rejected') {
      killAll();
      throw cjsSettled.reason;
    }
    if (cjsSettled.value.code !== 0) {
      throw new Error(formatFailure(compiler, plan.cjsArgs, cjsSettled.value));
    }

    if (esmSettled.status === 'rejected') {
      throw esmSettled.reason;
    }
    if (!cjsFailed && esmSettled.value.code !== 0) {
      if (esmSettled.value.output) {
        process.stderr.write(esmSettled.value.output);
      }
      throw new Error(formatFailure(compiler, plan.esmArgs, esmSettled.value));
    }
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    killAll();
  }
}

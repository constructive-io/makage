import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  canSkipEsmTypecheck,
  computeBuildPlan,
  hasParallelOutputCollision,
  parseBuildTsArgs,
  shouldEmitEsmDeclarations,
} from '../src/commands/buildTs';
import {
  findWorkspaceTypescriptInfo,
  resolveBundledTs7Binary,
  resolveCompiler,
} from '../src/commands/compiler';
import { ResolvedTsconfig } from '../src/commands/tsconfig';

function makeConfig(
  compilerOptions: Record<string, any>,
  ownCompilerOptions: Record<string, any> = compilerOptions,
  extra: Partial<ResolvedTsconfig> = {}
): ResolvedTsconfig {
  const outDir = compilerOptions.outDir
    ? path.resolve('/tmp/demo', compilerOptions.outDir)
    : undefined;
  const declarationDir = compilerOptions.declarationDir
    ? path.resolve('/tmp/demo', compilerOptions.declarationDir)
    : undefined;
  const tsBuildInfoFile = compilerOptions.tsBuildInfoFile
    ? path.resolve('/tmp/demo', compilerOptions.tsBuildInfoFile)
    : undefined;

  return {
    configPath: '/tmp/demo/tsconfig.json',
    configFiles: ['/tmp/demo/tsconfig.json'],
    compilerOptions,
    ownCompilerOptions,
    resolvedOutDir: outDir,
    resolvedDeclarationDir: declarationDir,
    resolvedTsBuildInfoFile: tsBuildInfoFile,
    hasUnresolvedExtends: false,
    ...extra,
  };
}

describe('parseBuildTsArgs', () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('parses defaults and flags', () => {
    delete process.env.MAKAGE_COMPILER;
    delete process.env.MAKAGE_SEQUENTIAL;

    expect(parseBuildTsArgs([])).toEqual({
      isDev: false,
      compiler: 'auto',
      sequential: false,
      esmDeclarations: false,
      esmCheck: false,
    });

    expect(
      parseBuildTsArgs([
        '--dev',
        '--compiler',
        'tsc',
        '--sequential',
        '--esm-declarations',
        '--esm-check',
      ])
    ).toEqual({
      isDev: true,
      compiler: 'tsc',
      sequential: true,
      esmDeclarations: true,
      esmCheck: true,
    });

    expect(parseBuildTsArgs(['--compiler=ts7']).compiler).toBe('ts7');
  });

  it('respects MAKAGE_COMPILER & MAKAGE_SEQUENTIAL env and rejects missing/unknown flags', () => {
    process.env.MAKAGE_COMPILER = 'tsc';
    process.env.MAKAGE_SEQUENTIAL = '1';
    expect(parseBuildTsArgs([]).compiler).toBe('tsc');
    expect(parseBuildTsArgs([]).sequential).toBe(true);
    expect(parseBuildTsArgs(['--compiler', 'ts7']).compiler).toBe('ts7');
    expect(() => parseBuildTsArgs(['--compiler'])).toThrow(/Missing value for --compiler/);
    expect(() => parseBuildTsArgs(['--compiler', 'invalid'])).toThrow(/Invalid --compiler/);
    expect(() => parseBuildTsArgs(['--unknown-flag'])).toThrow(/Unknown option/);
  });
});

describe('computeBuildPlan (CJS-first invariants & TS5069 safety)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'makage-plan-'));
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        main: 'index.js',
        module: 'esm/index.js',
        types: 'index.d.ts',
      })
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('passes -p tsconfig.json on CJS and skips redundant check + .d.ts on ESM', () => {
    const cjs = makeConfig({
      outDir: 'dist',
      declaration: true,
      module: 'nodenext',
      moduleResolution: 'nodenext',
    });
    const esm = makeConfig(
      { outDir: 'dist/esm', declaration: true, module: 'es2022', moduleResolution: 'bundler' },
      { outDir: 'dist/esm', module: 'es2022', moduleResolution: 'bundler' }
    );

    const plan = computeBuildPlan(tmpDir, parseBuildTsArgs([]), cjs, esm, true, true);
    expect(plan.cjsArgs).toEqual(['-p', 'tsconfig.json']);
    expect(plan.esmArgs).toEqual([
      '-p',
      'tsconfig.esm.json',
      '--noCheck',
      '--declaration',
      'false',
    ]);
    expect(plan.collisionReason).toBeNull();
  });

  it('prevents TS5069 on --dev when declaration is omitted, and disables inherited declarationMap/isolatedDeclarations/incremental on ESM', () => {
    // Omitted declaration in CJS must NOT add --declarationMap in --dev (TS5069!)
    const noDeclCjs = makeConfig({ outDir: 'dist', module: 'nodenext' });
    const planNoDecl = computeBuildPlan(
      tmpDir,
      parseBuildTsArgs(['--dev']),
      noDeclCjs,
      null,
      false,
      true
    );
    expect(planNoDecl.cjsArgs).toEqual(['-p', 'tsconfig.json']);

    // Inherited declarationMap + isolatedDeclarations + incremental must be disabled on ESM
    const cjs = makeConfig({
      outDir: 'dist',
      declaration: true,
      declarationMap: true,
      isolatedDeclarations: true,
      incremental: true,
    });
    const esm = makeConfig(
      {
        outDir: 'dist/esm',
        declaration: true,
        declarationMap: true,
        isolatedDeclarations: true,
        incremental: true,
        module: 'es2022',
      },
      { outDir: 'dist/esm', module: 'es2022' }
    );

    const plan = computeBuildPlan(tmpDir, parseBuildTsArgs(['--dev']), cjs, esm, true, true);
    expect(plan.cjsArgs).toEqual(['-p', 'tsconfig.json', '--declarationMap']);
    expect(plan.esmArgs).toEqual([
      '-p',
      'tsconfig.esm.json',
      '--noCheck',
      '--declaration',
      'false',
      '--declarationMap',
      'false',
      '--isolatedDeclarations',
      'false',
      '--incremental',
      'false',
    ]);
  });

  it('preserves ESM declarations for explicit tsconfig, composite, declarationDir, emitDeclarationOnly, flag, and package.json#exports', () => {
    const cjs = makeConfig({ outDir: 'dist', declaration: true });
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true }, { declaration: true }), tmpDir, false)
    ).toBe(true);
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true, composite: true }, {}), tmpDir, false)
    ).toBe(true);
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true, declarationDir: 'dist/types' }, {}), tmpDir, false)
    ).toBe(true);
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true, emitDeclarationOnly: true }, {}), tmpDir, false)
    ).toBe(true);
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true }, {}), tmpDir, true)
    ).toBe(true);

    // Dual exports targeting ./esm/index.js without root types override requires companion ./esm/index.d.ts!
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        types: 'index.d.ts',
        exports: { '.': { import: './esm/index.js', require: './index.js' } },
      })
    );
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true }, {}), tmpDir, false)
    ).toBe(true);

    // Exports that explicitly point to root ./index.d.ts (like graphql/codegen) do NOT need esm/*.d.ts
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({
        name: 'demo',
        exports: { '.': { types: './index.d.ts', default: './index.js' } },
      })
    );
    expect(
      shouldEmitEsmDeclarations(cjs, makeConfig({ outDir: 'dist/esm', declaration: true }, {}), tmpDir, false)
    ).toBe(false);
  });

  it('omits --noCheck when effective include/exclude/types/lib/jsx differ or ESM uses stricter node resolution', () => {
    const cjs = makeConfig(
      { outDir: 'dist', declaration: true, moduleResolution: 'bundler' },
      {},
      { effectiveInclude: ['src/**/*'], effectiveExclude: ['dist', 'src/browser/**/*'] }
    );
    const esmDifferentExclude = makeConfig(
      { outDir: 'dist/esm', declaration: false, moduleResolution: 'bundler' },
      {},
      { effectiveInclude: ['src/**/*'], effectiveExclude: ['dist'] }
    );
    expect(canSkipEsmTypecheck(cjs, esmDifferentExclude, true, false)).toBe(false);

    const esmStricterResolution = makeConfig(
      { outDir: 'dist/esm', declaration: false, moduleResolution: 'nodenext' },
      {},
      { effectiveInclude: ['src/**/*'], effectiveExclude: ['dist', 'src/browser/**/*'] }
    );
    expect(canSkipEsmTypecheck(cjs, esmStricterResolution, true, false)).toBe(false);

    const esmDifferentLib = makeConfig(
      { outDir: 'dist/esm', declaration: false, moduleResolution: 'bundler', lib: ['DOM'] },
      {},
      { effectiveInclude: ['src/**/*'], effectiveExclude: ['dist', 'src/browser/**/*'] }
    );
    expect(canSkipEsmTypecheck(cjs, esmDifferentLib, true, false)).toBe(false);
  });

  it('detects parallel output collisions on identical/omitted outDir, declarationDir, or tsBuildInfoFile', () => {
    const cjs = makeConfig({ outDir: 'dist', declaration: true });
    const esmSameOut = makeConfig({ outDir: 'dist', declaration: false });
    expect(hasParallelOutputCollision(cjs, esmSameOut, false)).toContain('identical outDir');

    const esmNoOut = makeConfig({ declaration: false });
    expect(hasParallelOutputCollision(cjs, esmNoOut, false)).toContain('omitted outDir');

    const cjsBuildInfo = makeConfig({ outDir: 'dist', tsBuildInfoFile: 'dist/.tsbuildinfo' });
    const esmBuildInfo = makeConfig({ outDir: 'dist/esm', tsBuildInfoFile: 'dist/.tsbuildinfo' });
    expect(hasParallelOutputCollision(cjsBuildInfo, esmBuildInfo, false)).toContain(
      'identical tsBuildInfoFile'
    );
  });

  it('returns esmArgs=null for CJS-only packages without tsconfig.esm.json', () => {
    const cjs = makeConfig({ outDir: 'dist', declaration: true });
    const plan = computeBuildPlan(tmpDir, parseBuildTsArgs([]), cjs, null, false, true);
    expect(plan.cjsArgs).toEqual(['-p', 'tsconfig.json']);
    expect(plan.esmArgs).toBeNull();
  });
});

describe('resolveBundledTs7Binary & resolveCompiler', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'makage-comp-'));
    fs.writeFileSync(path.join(tmpDir, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves the bundled native TypeScript 7.1.2 executable directly', () => {
    const exe = resolveBundledTs7Binary();
    expect(exe).not.toBeNull();
    expect(fs.existsSync(exe!)).toBe(true);

    const res = spawnSync(exe!, ['--version'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/Version 7\.1\./);
  });

  it('selects ts7 in auto mode for compatible TS 6+ configs and guards TS 5 omitted defaults & unresolved extends', () => {
    // Simulate a TS 6.0.3 workspace
    const tsDir = path.join(tmpDir, 'node_modules', 'typescript');
    fs.mkdirSync(path.join(tsDir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(tsDir, 'package.json'), JSON.stringify({ version: '6.0.3' }));
    fs.writeFileSync(path.join(tsDir, 'bin', 'tsc'), '#!/usr/bin/env node\n');

    const modern = makeConfig({
      target: 'es2022',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      outDir: 'dist',
      rootDir: 'src',
      types: ['node'],
      strict: true,
    });
    expect(resolveCompiler('auto', tmpDir, modern, null, false).kind).toBe('ts7');

    // Unresolved extends must fail-safe to workspace tsc
    const unresolved = makeConfig(modern.compilerOptions, modern.ownCompilerOptions, {
      hasUnresolvedExtends: true,
    });
    const resUnresolved = resolveCompiler('auto', tmpDir, unresolved, null, false);
    expect(resUnresolved.kind).toBe('tsc');
    expect(resUnresolved.cmd).toBe(process.execPath);
    expect(resUnresolved.argsPrefix).toEqual([path.join(tsDir, 'bin', 'tsc')]);
    expect(resUnresolved.useShell).toBe(false);

    // Non-ESM package omitting `module` must fail-safe to tsc (CJS-first guard!)
    const omittedModule = makeConfig({ outDir: 'dist', rootDir: 'src', strict: true, types: [] });
    const resOmitMod = resolveCompiler('auto', tmpDir, omittedModule, null, false);
    expect(resOmitMod.kind).toBe('tsc');
    expect(resOmitMod.fallbackReason).toContain('omits module');

    // Simulate a TS 5.9.3 workspace: omitting `types` or `rootDir` must fall back to tsc
    fs.writeFileSync(path.join(tsDir, 'package.json'), JSON.stringify({ version: '5.9.3' }));
    const ts5OmittedTypes = makeConfig({
      target: 'es2022',
      module: 'nodenext',
      moduleResolution: 'nodenext',
      outDir: 'dist',
      rootDir: 'src',
      strict: true,
    });
    const resTs5 = resolveCompiler('auto', tmpDir, ts5OmittedTypes, null, false);
    expect(resTs5.kind).toBe('tsc');
    expect(resTs5.fallbackReason).toContain('omitted types');

    // Workspace info detects supportsNoCheck for TS 5.9.3 vs 5.5.0
    expect(findWorkspaceTypescriptInfo(tmpDir).supportsNoCheck).toBe(true);
    fs.writeFileSync(path.join(tsDir, 'package.json'), JSON.stringify({ version: '5.5.4' }));
    expect(findWorkspaceTypescriptInfo(tmpDir).supportsNoCheck).toBe(false);
  });
});

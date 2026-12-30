import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  findTs5DefaultReliantOmissions,
  findTs7IncompatibleOptions,
  resolveTsconfig,
  stripJsonCommentsAndTrailingCommas,
} from '../src/commands/tsconfig';

describe('stripJsonCommentsAndTrailingCommas', () => {
  it('strips UTF-8 BOM, line/block comments, and trailing commas while preserving strings and escaped quotes', () => {
    const raw = `\uFEFF{
      // single-line comment
      "compilerOptions": {
        /* multi-line
           comment */
        "target": "es2022",
        "homepage": "https://constructive.io/docs/*not-a-comment*/",
        "winPath": "C:\\\\temp\\\\", // trailing backslash before closing quote
        "quoted": "value with \\"//not-a-comment\\" inside",
      },
      "include": ["src/**/*",],
    }`;

    const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
    expect(parsed.compilerOptions.target).toBe('es2022');
    expect(parsed.compilerOptions.homepage).toBe('https://constructive.io/docs/*not-a-comment*/');
    expect(parsed.compilerOptions.winPath).toBe('C:\\temp\\');
    expect(parsed.compilerOptions.quoted).toBe('value with "//not-a-comment" inside');
    expect(parsed.include).toEqual(['src/**/*']);
  });
});

describe('resolveTsconfig', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'makage-tsconfig-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('merges multi-level extends chains, rebases outDir, and computes effective file arrays', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.base.json'),
      `\uFEFF{
        // base config with UTF-8 BOM
        "compilerOptions": {
          "target": "es2022",
          "module": "nodenext",
          "moduleResolution": "nodenext",
          "declaration": true,
        },
        "exclude": ["dist", "node_modules"]
      }`
    );

    const pkgDir = path.join(tmpDir, 'packages', 'demo');
    fs.mkdirSync(pkgDir, { recursive: true });

    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.json'),
      JSON.stringify({
        extends: '../../tsconfig.base.json',
        compilerOptions: { outDir: 'dist', rootDir: 'src' },
        include: ['src/**/*'],
      })
    );

    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.esm.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { module: 'es2022', moduleResolution: 'bundler', outDir: 'dist/esm' },
      })
    );

    const resolved = resolveTsconfig('tsconfig.esm.json', pkgDir);
    expect(resolved).not.toBeNull();
    expect(resolved!.hasUnresolvedExtends).toBe(false);
    expect(resolved!.compilerOptions.declaration).toBe(true);
    expect(resolved!.ownCompilerOptions.declaration).toBeUndefined();
    expect(resolved!.compilerOptions.moduleResolution).toBe('bundler');
    expect(resolved!.resolvedOutDir).toBe(path.join(pkgDir, 'dist', 'esm'));
    expect(resolved!.effectiveInclude).toEqual(['src/**/*']);
    expect(resolved!.effectiveExclude).toEqual(['dist', 'node_modules']);
    expect(resolved!.configFiles).toHaveLength(3);
  });

  it('supports array extends (later wins), ${configDir}, and terminates on cyclic extends', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'base-a.json'),
      JSON.stringify({
        compilerOptions: { target: 'es2020', strict: false, outDir: '${configDir}/dist' },
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'base-b.json'),
      JSON.stringify({ compilerOptions: { strict: true } })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.json'),
      JSON.stringify({ extends: ['./base-a.json', './base-b.json'] })
    );

    const merged = resolveTsconfig('tsconfig.json', tmpDir);
    expect(merged!.hasUnresolvedExtends).toBe(false);
    expect(merged!.compilerOptions.target).toBe('es2020');
    expect(merged!.compilerOptions.strict).toBe(true);
    expect(merged!.resolvedOutDir).toBe(path.join(tmpDir, 'dist'));

    // Cyclic extends terminates cleanly
    fs.writeFileSync(path.join(tmpDir, 'cycle-a.json'), JSON.stringify({ extends: './cycle-b.json' }));
    fs.writeFileSync(path.join(tmpDir, 'cycle-b.json'), JSON.stringify({ extends: './cycle-a.json' }));
    const cyclic = resolveTsconfig('cycle-a.json', tmpDir);
    expect(cyclic).not.toBeNull();
  });

  it('flags hasUnresolvedExtends when a parent config cannot be resolved', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.json'),
      JSON.stringify({
        extends: './does-not-exist.json',
        compilerOptions: { outDir: 'dist' },
      })
    );

    const resolved = resolveTsconfig('tsconfig.json', tmpDir);
    expect(resolved).not.toBeNull();
    expect(resolved!.hasUnresolvedExtends).toBe(true);
  });
});

describe('findTs7IncompatibleOptions & findTs5DefaultReliantOmissions', () => {
  it('returns empty list for modern TS 6/7 configs', () => {
    expect(
      findTs7IncompatibleOptions({
        target: 'es2022',
        module: 'nodenext',
        moduleResolution: 'nodenext',
        esModuleInterop: true,
        strict: true,
        declaration: true,
      })
    ).toEqual([]);

    expect(
      findTs7IncompatibleOptions({
        target: 'es2022',
        module: 'es2022',
        moduleResolution: 'bundler',
      })
    ).toEqual([]);
  });

  it('detects options removed or mismatched in TypeScript 7 (TS5108 / TS5110)', () => {
    expect(findTs7IncompatibleOptions({ moduleResolution: 'node' })).toEqual([
      'moduleResolution=node',
    ]);
    expect(findTs7IncompatibleOptions({ moduleResolution: 'node10' })).toEqual([
      'moduleResolution=node10',
    ]);
    expect(findTs7IncompatibleOptions({ baseUrl: '.' })).toEqual(['baseUrl']);
    expect(findTs7IncompatibleOptions({ target: 'ES5' })).toEqual(['target=ES5']);
    expect(findTs7IncompatibleOptions({ esModuleInterop: false })).toEqual([
      'esModuleInterop=false',
    ]);
    expect(
      findTs7IncompatibleOptions({ module: 'es2022', moduleResolution: 'nodenext' })
    ).toEqual(['module=es2022 with moduleResolution=nodenext']);
  });

  it('detects omitted options whose defaults flipped between TS 5 and TS 6/7', () => {
    expect(findTs5DefaultReliantOmissions({ outDir: 'dist' }, true)).toEqual([
      'omitted module (TS 7 defaults to esnext)',
      'omitted rootDir',
      'omitted types (TS 7 defaults to [])',
      'omitted strict (TS 7 defaults to true)',
    ]);

    expect(
      findTs5DefaultReliantOmissions(
        { module: 'nodenext', rootDir: 'src', outDir: 'dist', types: ['node'], strict: true },
        true
      )
    ).toEqual([]);
  });
});

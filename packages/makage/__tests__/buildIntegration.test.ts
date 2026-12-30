import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAKAGE_PKG_ROOT = path.resolve(__dirname, '..');
const DIST_CLI = path.join(MAKAGE_PKG_ROOT, 'dist', 'cli.js');
const DIST_CLI_DTS = path.join(MAKAGE_PKG_ROOT, 'dist', 'cli.d.ts');
const WORKSPACE_TSC_BIN_DIR = path.resolve(MAKAGE_PKG_ROOT, '..', '..', 'node_modules', '.bin');

function runMakageCli(
  args: string[],
  cwd: string,
  envExtra: Record<string, string | undefined> = {}
) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${WORKSPACE_TSC_BIN_DIR}${path.delimiter}${process.env.PATH || ''}`,
    ...envExtra,
  };
  for (const [k, v] of Object.entries(envExtra)) {
    if (v === undefined) delete env[k];
  }
  return spawnSync(process.execPath, [DIST_CLI, ...args], {
    cwd,
    env,
    encoding: 'utf8',
  });
}

function createModernCjsFirstWorkspace(baseDir: string) {
  fs.writeFileSync(path.join(baseDir, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
  fs.writeFileSync(path.join(baseDir, 'LICENSE'), 'MIT License\n');
  fs.writeFileSync(path.join(baseDir, 'FOOTER.md'), 'Built with makage.\n');
  fs.writeFileSync(
    path.join(baseDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'es2022',
          module: 'nodenext',
          moduleResolution: 'nodenext',
          esModuleInterop: true,
          strict: true,
          declaration: true,
          types: [],
          skipLibCheck: true,
        },
        exclude: ['dist', 'node_modules'],
      },
      null,
      2
    )
  );

  const pkgDir = path.join(baseDir, 'packages', 'demo');
  fs.mkdirSync(path.join(pkgDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name: '@test/demo',
        version: '1.0.0',
        main: 'index.js',
        module: 'esm/index.js',
        types: 'index.d.ts',
        publishConfig: { directory: 'dist' },
      },
      null,
      2
    )
  );
  fs.writeFileSync(path.join(pkgDir, 'README.md'), '# Demo Package\n');
  fs.writeFileSync(
    path.join(pkgDir, 'tsconfig.json'),
    JSON.stringify(
      {
        extends: '../../tsconfig.json',
        compilerOptions: { outDir: 'dist', rootDir: 'src' },
        include: ['src/**/*'],
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    path.join(pkgDir, 'tsconfig.esm.json'),
    JSON.stringify(
      {
        extends: './tsconfig.json',
        compilerOptions: { outDir: 'dist/esm', module: 'es2022', moduleResolution: 'bundler' },
      },
      null,
      2
    )
  );

  // Include a bare type re-export (without `export type`) to verify TS 7 --noCheck elides it in ESM
  fs.writeFileSync(
    path.join(pkgDir, 'src', 'types.ts'),
    'export interface GreetingOptions { excited?: boolean; }\n'
  );
  fs.writeFileSync(
    path.join(pkgDir, 'src', 'index.ts'),
    [
      "import { GreetingOptions } from './types';",
      "export { GreetingOptions } from './types';",
      'export function greet(name: string, opts?: GreetingOptions): string {',
      '  return opts?.excited ? `Hello, ${name}!` : `Hello, ${name}`;',
      '}',
    ].join('\n') + '\n'
  );

  return pkgDir;
}

describe('makage build integration (compiled dist/cli.js)', () => {
  let tmpDir: string;

  beforeAll(() => {
    if (!fs.existsSync(DIST_CLI)) {
      throw new Error(`Expected built CLI at ${DIST_CLI}; run "pnpm build" before tests.`);
    }
  });

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'makage-int-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('keeps dist/cli.d.ts as a module (not ambient globals) and dist/cli.js executable', () => {
    const cliDts = fs.readFileSync(DIST_CLI_DTS, 'utf8');
    expect(cliDts).not.toContain('declare const cmd');
    expect(cliDts).toContain('export {}');

    if (process.platform !== 'win32') {
      const mode = fs.statSync(DIST_CLI).mode & 0o111;
      expect(mode).not.toBe(0);
    }
  });

  it('builds CJS-first dual output via TS 7.1.2 native, elides bare type re-exports in ESM, and skips duplicate esm .d.ts', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);
    const res = runMakageCli(['build'], pkgDir);

    expect(res.status).toBe(0);
    expect(res.stdout).toContain('[makage] ts7 (CJS + ESM)');

    // Primary CJS output + .d.ts at dist root
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'index.d.ts'))).toBe(true);
    // Secondary ESM JS without duplicate .d.ts
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.d.ts'))).toBe(false);
    // Assets + README footer
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'LICENSE'))).toBe(true);
    expect(fs.readFileSync(path.join(pkgDir, 'dist', 'README.md'), 'utf8')).toContain(
      'Built with makage.'
    );

    // Verify bare type re-export was elided from ESM output (does not crash at runtime)
    const esmIndex = fs.readFileSync(path.join(pkgDir, 'dist', 'esm', 'index.js'), 'utf8');
    expect(esmIndex).not.toContain('GreetingOptions');

    // Runtime CJS require() check
    const cjsRun = spawnSync(
      process.execPath,
      [
        '-e',
        `const { greet } = require(${JSON.stringify(path.join(pkgDir, 'dist', 'index.js'))}); console.log(greet('Dan', { excited: true }));`,
      ],
      { encoding: 'utf8' }
    );
    expect(cjsRun.status).toBe(0);
    expect(cjsRun.stdout.trim()).toBe('Hello, Dan!');

    // Runtime ESM import() check
    const esmUrl = pathToFileURL(path.join(pkgDir, 'dist', 'esm', 'index.js')).href;
    const esmRun = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { greet } from ${JSON.stringify(esmUrl)}; console.log(greet('Dan', { excited: true }));`,
      ],
      { encoding: 'utf8' }
    );
    expect(esmRun.status).toBe(0);
    expect(esmRun.stdout.trim()).toBe('Hello, Dan!');
  });

  it('emits declarationMap in --dev mode without duplicating esm declarations', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);
    const res = runMakageCli(['build', '--dev'], pkgDir);

    expect(res.status).toBe(0);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'index.d.ts.map'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.d.ts'))).toBe(false);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.d.ts.map'))).toBe(false);
  });

  it('supports CJS-only packages without tsconfig.esm.json and fails fast if tsconfig.json is missing', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);
    fs.rmSync(path.join(pkgDir, 'tsconfig.esm.json'));

    const res = runMakageCli(['build'], pkgDir);
    expect(res.status).toBe(0);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm'))).toBe(false);

    // Removing local tsconfig.json must fail fast (never walk up to monorepo root and pollute sibling src/)
    const siblingDir = path.join(tmpDir, 'packages', 'sibling', 'src');
    fs.mkdirSync(siblingDir, { recursive: true });
    fs.writeFileSync(path.join(siblingDir, 'keep.ts'), 'export const keep = 1;\n');
    fs.rmSync(path.join(pkgDir, 'tsconfig.json'));

    const resMissing = runMakageCli(['build'], pkgDir);
    expect(resMissing.status).toBe(1);
    expect(resMissing.stderr).toContain('tsconfig.json not found');
    expect(fs.readdirSync(siblingDir)).toEqual(['keep.ts']);
  });

  it('falls back to workspace tsc for TS 5 moduleResolution=node AND for omitted module (preserving CJS output)', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'es2022',
          module: 'commonjs',
          moduleResolution: 'node',
          esModuleInterop: true,
          strict: true,
          declaration: true,
          skipLibCheck: true,
        },
      })
    );
    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.esm.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { outDir: 'dist/esm', module: 'es2022', declaration: false },
      })
    );

    const res = runMakageCli(['build'], pkgDir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('using workspace tsc');
    expect(res.stdout).toContain('moduleResolution=node');
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.js'))).toBe(true);

    // Omitted `module` in non-ESM package must also fall back to workspace tsc so dist/index.js stays CJS!
    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { outDir: 'dist', rootDir: 'src', strict: true, types: [] },
        include: ['src/**/*'],
      })
    );
    fs.rmSync(path.join(pkgDir, 'tsconfig.esm.json'));
    const resOmitted = runMakageCli(['build'], pkgDir);
    expect(resOmitted.status).toBe(0);
    expect(resOmitted.stdout).toContain('omits module');
    const cjsCode = fs.readFileSync(path.join(pkgDir, 'dist', 'index.js'), 'utf8');
    expect(cjsCode).toContain('exports.');
  });

  it('surfaces CJS type errors, flushes buffered ESM-only failures, and serializes colliding outDirs', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);

    // 1. CJS type error fails build cleanly
    fs.writeFileSync(path.join(pkgDir, 'src', 'index.ts'), 'export const bad: number = "oops";\n');
    const resCjsErr = runMakageCli(['build'], pkgDir);
    expect(resCjsErr.status).toBe(1);
    expect(resCjsErr.stdout + resCjsErr.stderr).toContain('TS2322');

    // 2. ESM-only failure (broken tsconfig.esm.json) flushes buffered ESM error to stderr
    fs.writeFileSync(path.join(pkgDir, 'src', 'index.ts'), 'export const ok = 1;\n');
    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.esm.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { outDir: 'dist/esm', module: 'es2022', target: 'nonexistent-target' },
      })
    );
    const resEsmErr = runMakageCli(['build'], pkgDir);
    expect(resEsmErr.status).toBe(1);
    expect(resEsmErr.stderr).toContain('TS6046');

    // 3. Colliding outDir falls back to sequential execution cleanly
    fs.writeFileSync(
      path.join(pkgDir, 'tsconfig.esm.json'),
      JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { module: 'es2022', moduleResolution: 'bundler' },
      })
    );
    const resCollide = runMakageCli(['build'], pkgDir);
    expect(resCollide.status).toBe(0);
    expect(resCollide.stdout).toContain('sequentially');
  });

  it('supports --sequential, --compiler tsc, and --esm-declarations flags end-to-end', () => {
    const pkgDir = createModernCjsFirstWorkspace(tmpDir);

    const resSeq = runMakageCli(['build', '--sequential', '--esm-declarations'], pkgDir);
    expect(resSeq.status).toBe(0);
    expect(resSeq.stdout).toContain('[makage] ts7 (CJS)');
    expect(resSeq.stdout).toContain('[makage] ts7 (ESM)');
    expect(fs.existsSync(path.join(pkgDir, 'dist', 'esm', 'index.d.ts'))).toBe(true);

    const resTsc = runMakageCli(['build', '--compiler', 'tsc'], pkgDir);
    expect(resTsc.status).toBe(0);
    expect(resTsc.stdout).toContain('[makage] tsc (CJS + ESM)');
  });
});

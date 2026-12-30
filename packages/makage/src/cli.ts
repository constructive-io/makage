#!/usr/bin/env node

const [, , cmd, ...rest] = process.argv;

async function main() {
  try {
    // Lazy-load only the requested command so heavy dependencies (yaml, glob)
    // do not add startup latency to build/clean/copy/assets commands.
    switch (cmd) {
    case 'copy': {
      const { runCopy } = await import('./commands/copy');
      await runCopy(rest);
      break;
    }
    case 'clean': {
      const { runClean } = await import('./commands/clean');
      await runClean(rest);
      break;
    }
    case 'readme-footer': {
      const { runReadmeFooter } = await import('./commands/readmeFooter');
      await runReadmeFooter(rest);
      break;
    }
    case 'assets': {
      const { runAssets } = await import('./commands/assets');
      await runAssets(rest);
      break;
    }
    case 'build': {
      const { runBuild } = await import('./commands/build');
      await runBuild(rest);
      break;
    }
    case 'build-ts': {
      const { runBuildTs } = await import('./commands/buildTs');
      await runBuildTs(rest);
      break;
    }
    case 'update-workspace': {
      const { runUpdateWorkspace } = await import('./commands/updateWorkspace');
      await runUpdateWorkspace(rest);
      break;
    }
    case 'update-deps': {
      const { runUpdateDeps } = await import('./commands/updateDeps');
      await runUpdateDeps(rest);
      break;
    }
    case 'deps': {
      const { runDeps } = await import('./commands/deps');
      await runDeps(rest);
      break;
    }
    case 'check-publish': {
      const { runCheckPublish } = await import('./commands/checkPublish');
      await runCheckPublish(rest);
      break;
    }
    case '-h':
    case '--help':
    default:
      printHelp();
      process.exit(cmd ? 1 : 0);
    }
  } catch (err) {
    console.error('[makage] error:', (err as Error).message);
    process.exit(1);
  }
}

function printHelp() {
  console.log(`
makage – tiny build helper

Usage:
  makage build [--dev] [--compiler auto|ts7|tsc] [--sequential]
                                  (clean + build-ts + assets + check-publish)
  makage clean [path...]          (defaults to "dist")
  makage copy [...sources] <dest> [--flat] [--footer]
  makage readme-footer --source <file> --footer <file> --dest <file>
  makage assets
  makage build-ts [--dev] [--compiler auto|ts7|tsc] [--sequential]
                  [--esm-declarations] [--esm-check]
  makage update-workspace
  makage update-deps --from <source-workspace> --in <target-repo> [--dry-run]
  makage deps <sibling-repo...> [--all] [--list] [--dry-run] [--install] [--json]
                                  (update this workspace from sibling repos, e.g. ../constructive)
  makage check-publish [path] [--strict]
                                  (check dist/package.json for workspace: specs the
                                   publish step cannot resolve; --strict rejects all)
`);
}

main();

export {};

import { runAssets } from './assets';
import { runBuildTs } from './buildTs';
import { runCheckPublish } from './checkPublish';
import { runClean } from './clean';

export async function runBuild(args: string[]) {
  console.log('[makage] starting full build...\n');

  await runClean([]);
  await runBuildTs(args);
  await runAssets([]);
  await runCheckPublish([]);

  console.log('\n[makage] build complete!');
}

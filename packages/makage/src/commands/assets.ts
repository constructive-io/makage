import fs from 'node:fs/promises';
import path from 'node:path';

import { runCopy } from './copy';
import { runReadmeFooter } from './readmeFooter';
import { findWorkspaceRoot } from './workspace';

async function resolveRootFile(root: string | null, filename: string): Promise<string | null> {
  if (!root) return null;
  const filePath = path.join(root, filename);
  try {
    await fs.access(filePath);
    return filePath;
  } catch {
    return null;
  }
}

export async function runAssets(_args: string[]) {
  const root = await findWorkspaceRoot(process.cwd());
  const [licensePath, footerPath] = await Promise.all([
    resolveRootFile(root, 'LICENSE'),
    resolveRootFile(root, 'FOOTER.md'),
  ]);

  const copyTask = licensePath
    ? runCopy([licensePath, 'package.json', 'dist', '--flat'])
    : runCopy(['package.json', 'dist', '--flat']).then(() => {
      console.log('[makage] no LICENSE found at workspace root, skipping');
    });

  const readmeTask = footerPath
    ? runReadmeFooter([
      '--source', 'README.md',
      '--footer', footerPath,
      '--dest', path.join('dist', 'README.md'),
    ])
    : runCopy(['README.md', 'dist', '--flat']);

  // Wait for both tasks to settle so an error in one does not leave writes in flight
  const results = await Promise.allSettled([copyTask, readmeTask]);
  for (const res of results) {
    if (res.status === 'rejected') {
      throw res.reason;
    }
  }
}

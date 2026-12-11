import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const sample = fileURLToPath(new URL('../../sample/', import.meta.url));

export async function makeDemo(): Promise<string> {
  const container = await mkdtemp(join(tmpdir(), 'openspec-studio-'));
  const root = join(container, 'openops-platform');
  await mkdir(root);
  await cp(sample, root, { recursive: true, errorOnExist: true });
  const git = (...args: string[]) => exec('git', args, { cwd: root });
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'OpenOps Engineering');
  await git('config', 'user.email', 'engineering@example.test');
  await git('add', 'openspec/specs');
  await git('commit', '-m', 'Define platform capability specifications');
  await git('add', '.');
  await git('commit', '-m', 'Open session, billing, and event changes');
  return root;
}

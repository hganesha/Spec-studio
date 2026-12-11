import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { parse } from 'yaml';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const cli = resolve(require.resolve('@fission-ai/openspec'), '../../bin/openspec.js');
const changeId = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const specPath = /^openspec\/specs\/(.+)\/spec\.md$/u;
const changePath = /^openspec\/changes\/(?!archive\/)([^/]+)\//u;

export interface NativeResult {
  ok: boolean;
  output: string;
  data?: unknown;
}

function tryJson(source: string): unknown {
  try { return JSON.parse(source); } catch { return undefined; }
}

async function runNative(root: string, args: string[]): Promise<NativeResult> {
  const options = {
    cwd: root, timeout: 45_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', NO_COLOR: '1', CI: '1' },
  };
  try {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], options);
    return { ok: true, output: [stdout, stderr].filter(Boolean).join('\n').trim(), data: tryJson(stdout) };
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    return {
      ok: false,
      output: [failure.stdout, failure.stderr].filter(Boolean).join('\n').trim() || failure.message,
      data: tryJson(failure.stdout ?? ''),
    };
  }
}

async function assertLocalPlanningHome(root: string): Promise<void> {
  const dir = join(root, 'openspec');
  if (!(await lstat(dir)).isDirectory()) throw new Error('OpenSpec must be a directory in this worktree.');
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink())) {
    throw new Error('Native CLI operations require an OpenSpec directory without symbolic links.');
  }
  try {
    const config = parse(await readFile(join(dir, 'config.yaml'), 'utf8'));
    if (config && typeof config === 'object' && Reflect.has(config, 'store')) {
      throw new Error('Open the standalone planning store itself to edit its native files.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function validateNative(root: string, path?: string, strict = false): Promise<NativeResult> {
  await assertLocalPlanningHome(root);
  const spec = path?.match(specPath)?.[1];
  const change = path?.match(changePath)?.[1];
  const options = spec
    ? ['--type', 'spec', '--', spec]
    : change ? ['--type', 'change', '--', change] : ['--all'];
  return runNative(root, ['validate', '--json', '--no-interactive', ...(strict ? ['--strict'] : []), ...options]);
}

export async function createChange(root: string, name: string, schema?: string): Promise<NativeResult> {
  if (!changeId.test(name)) throw new Error('Use a lowercase, kebab-case change name.');
  if (schema && !changeId.test(schema)) throw new Error('Use a lowercase, kebab-case schema name.');
  await assertLocalPlanningHome(root);
  return runNative(root, ['new', 'change', '--json', ...(schema ? ['--schema', schema] : []), '--', name]);
}

export async function archiveChange(root: string, name: string): Promise<NativeResult> {
  if (!changeId.test(name)) throw new Error('Use a lowercase, kebab-case change name.');
  await assertLocalPlanningHome(root);
  const checked = await validateNative(root, `openspec/changes/${name}/proposal.md`);
  if (!checked.ok) return checked;
  const tasks = await readFile(join(root, 'openspec', 'changes', name, 'tasks.md'), 'utf8')
    .catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  if (/^\s*[-+*]\s+\[(?!\s*x\s*\])[^\]\r\n]*\]/imu.test(tasks)) {
    return { ok: false, output: 'Complete the remaining tasks before archiving this change.' };
  }
  return runNative(root, ['archive', '--yes', '--json', '--', name]);
}

export async function nativeSchemas(root: string): Promise<NativeResult> {
  await assertLocalPlanningHome(root);
  return runNative(root, ['schemas', '--json']);
}

export async function history(root: string) {
  let commits: { hash: string; shortHash: string; author: string; date: string; subject: string }[] = [];
  const isGit = await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root }).then(() => true, () => false);
  if (isGit) {
    const { stdout } = await exec('git', ['log', '-n', '70', '--format=%H%x00%h%x00%an%x00%aI%x00%s', '--', 'openspec'], { cwd: root });
    commits = stdout.trimEnd().split('\n').filter(Boolean).map(line => {
      const [hash, shortHash, author, date, subject] = line.split('\0');
      return { hash, shortHash, author, date, subject };
    });
  }
  const archivePath = 'openspec/changes/archive';
  const archived = (await readdir(join(root, archivePath), { withFileTypes: true })
    .catch(error => { if (error.code === 'ENOENT') return []; throw error; }))
    .filter(entry => entry.isDirectory())
    .sort((left, right) => right.name.localeCompare(left.name))
    .map(entry => ({ id: entry.name, path: `${archivePath}/${entry.name}` }));
  return { commits, archived };
}

interface SourceFile { path: string; source: string }
interface PacketFile extends SourceFile { revision: string }

export function search(files: SourceFile[], query: string, limit = 100) {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  const results: { path: string; line: number; text: string }[] = [];
  for (const file of files) {
    if (file.path.toLowerCase().includes(term)) results.push({ path: file.path, line: 1, text: basename(file.path) });
    for (const [index, line] of file.source.split(/\r?\n/u).entries()) {
      if (line.toLowerCase().includes(term)) results.push({ path: file.path, line: index + 1, text: line.trim() });
      if (results.length >= limit) return results;
    }
  }
  return results;
}

export function traceability(files: SourceFile[]) {
  const links: { path: string; line: number; label: string; target: string; kind: string }[] = [];
  for (const file of files) {
    let heading = basename(file.path);
    for (const [index, line] of file.source.split(/\r?\n/u).entries()) {
      const title = line.match(/^#{2,4}\s+(?:(?:Requirement|Scenario):\s*)?(.+)/u)?.[1];
      if (title) heading = title;
      const seen = new Set<string>();
      const emit = (label: string, target: string) => {
        if (seen.has(target)) return;
        seen.add(target);
        const kind = /(^|\/)(tests?|__tests__)(\/|$)|\.(spec|test)\.[\w]+(?:#|$)/u.test(target)
          ? 'test' : /tasks\.md(?:#|$)/u.test(target) ? 'task'
            : /spec\.md(?:#|$)/u.test(target) ? 'requirement'
              : /^https?:\/\//u.test(target) ? 'external' : 'code';
        links.push({ path: file.path, line: index + 1, label, target, kind });
      };
      for (const match of line.matchAll(/\[([^\]]+)\]\(([^\s)]+)\)/gu)) emit(match[1], match[2]);
      for (const match of line.matchAll(/`((?:[\w.-]+\/)+[\w.-]+\.[\w]+(?:#[\w.-]+)?)`/gu)) emit(heading, match[1]);
    }
  }
  return links;
}

export function workPacket(context: { head: string | null; branch: string }, files: SourceFile[]) {
  const digest = (source: string) => createHash('sha256').update(source, 'utf8').digest('hex');
  const snapshots: PacketFile[] = [...files].sort((left, right) => left.path.localeCompare(right.path, 'en'))
    .map(({ path, source }) => ({ path, source, revision: digest(source) }));
  const id = digest(JSON.stringify(snapshots.map(({ path, revision }) => [path, revision])));
  return { id: `sha256:${id}`, gitHead: context.head, branch: context.branch, files: snapshots };
}

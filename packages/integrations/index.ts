import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, join, posix, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import { parseSpec } from '../spec/index.ts';
import { managedPath } from '../sync/files.ts';
import { WorkspaceError } from '../sync/types.ts';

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
    const planningDirectory = entries.some(entry => entry.parentPath === dir && entry.isDirectory() &&
      (entry.name === 'specs' || entry.name === 'changes'));
    if (!planningDirectory) throw new Error('Initialize a native OpenSpec planning root before running CLI operations.');
  }
}

export async function validateNative(root: string, path?: string, strict = false): Promise<NativeResult> {
  await assertLocalPlanningHome(root);
  const schema = path?.match(/^openspec\/schemas\/([^/]+)\/schema\.ya?ml$/u)?.[1];
  if (schema) return runNative(root, ['schema', 'validate', '--json', '--', schema]);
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
  return runNative(root, ['archive', '--yes', '--json', '--', name]);
}

export async function nativeSchemas(root: string): Promise<NativeResult> {
  await assertLocalPlanningHome(root);
  return runNative(root, ['schemas', '--json']);
}

function historyPath(path?: string): string {
  if (path === undefined) return 'openspec';
  if (!managedPath(path)) throw new WorkspaceError('Expected a Markdown or YAML path under openspec/.', 400);
  return path;
}

export async function history(root: string, { path, page = 0 }: { path?: string; page?: number } = {}) {
  const scope = historyPath(path);
  const pageSize = 70;
  let commits: { hash: string; shortHash: string; author: string; date: string; subject: string }[] = [];
  const isGit = await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root }).then(() => true, () => false);
  if (isGit) {
    const { stdout } = await exec('git', ['--literal-pathspecs', 'log', '-n', String(pageSize + 1), '--skip=' + page * pageSize,
      '--format=%H%x00%h%x00%an%x00%aI%x00%s', '--', scope], { cwd: root });
    commits = stdout.trimEnd().split('\n').filter(Boolean).map(line => {
      const [hash, shortHash, author, date, subject] = line.split('\0');
      return { hash, shortHash, author, date, subject };
    });
  }
  const hasMore = commits.length > pageSize;
  commits = commits.slice(0, pageSize);
  if (path) return { commits, hasMore, archived: [] };
  const archivePath = 'openspec/changes/archive';
  const archived = (await readdir(join(root, archivePath), { withFileTypes: true })
    .catch(error => { if (error.code === 'ENOENT') return []; throw error; }))
    .filter(entry => entry.isDirectory())
    .sort((left, right) => right.name.localeCompare(left.name))
    .map(entry => ({ id: entry.name, path: `${archivePath}/${entry.name}` }));
  return { commits, hasMore, archived };
}

export async function historyDiff(root: string, commit: string, path?: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(commit)) throw new WorkspaceError('Expected a full Git commit ID.', 400);
  const scope = historyPath(path);
  const { stdout } = await exec('git', ['--literal-pathspecs', 'show', '--format=', '--patch', '--root', '--diff-merges=first-parent',
    '--relative', '--no-color', '--no-ext-diff', '--no-textconv', `${commit}^{commit}`, '--', scope], { cwd: root, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 });
  return { diff: stdout };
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
  const links: { path: string; line: number; label: string; target: string; kind: string; resolvedPath?: string }[] = [];
  for (const file of files) {
    let heading = basename(file.path);
    for (const [index, line] of file.source.split(/\r?\n/u).entries()) {
      const title = line.match(/^#{2,4}\s+(?:(?:Requirement|Scenario):\s*)?(.+)/u)?.[1];
      if (title) heading = title;
      const seen = new Set<string>();
      const emit = (label: string, target: string, relative: boolean) => {
        if (seen.has(target)) return;
        seen.add(target);
        const kind = /(^|\/)(tests?|__tests__)(\/|$)|\.(spec|test)\.[\w]+(?:#|$)/u.test(target)
          ? 'test' : /tasks\.md(?:#|$)/u.test(target) ? 'task'
            : /spec\.md(?:#|$)/u.test(target) ? 'requirement'
              : /^https?:\/\//u.test(target) ? 'external' : 'code';
        const value = target.split(/[?#]/u)[0];
        const candidate = !value && target.startsWith('#') ? file.path
          : relative ? posix.join(posix.dirname(file.path), value) : posix.normalize(value);
        const resolvedPath = value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/iu.test(value) ||
          candidate.startsWith('../') || candidate === '..' || !candidate ? undefined : candidate;
        links.push({ path: file.path, line: index + 1, label, target, kind, resolvedPath });
      };
      for (const match of line.matchAll(/\[([^\]]+)\]\(([^\s)]+)\)/gu)) emit(match[1], match[2], true);
      for (const match of line.matchAll(/`((?:[\w.-]+\/)+[\w.-]+\.[\w]+(?:#[\w.-]+)?)`/gu)) emit(heading, match[1], false);
    }
  }
  return links;
}

export async function readEvidence(root: string, path: string) {
  if (!path || /[\\:\x00-\x1f]/u.test(path) || path.startsWith('/') ||
      path.split('/').some(part => part === '.' || part === '..' || part === '.git' || part === '')) {
    throw Object.assign(new Error('Evidence must be a Git-tracked project path.'), { statusCode: 400 });
  }
  try {
    const { stdout: ref } = await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, timeout: 5000 });
    const head = ref.trim();
    if (!/^[a-f0-9]{40,64}$/u.test(head)) throw new Error('Git HEAD is unavailable.');
    const { stdout } = await exec('git', ['cat-file', 'blob', `${head}:${path}`], {
      cwd: root, timeout: 5000, maxBuffer: 320_000, encoding: 'buffer',
    });
    if (stdout.includes(0)) throw new Error('The linked file is binary.');
    return { path, head, source: new TextDecoder('utf-8', { fatal: true }).decode(stdout) };
  } catch {
    throw Object.assign(new Error('This linked text file is unavailable in the current Git revision.'), { statusCode: 404 });
  }
}

interface DeltaTouch { id: string; path: string; operation: string }
interface DeltaOverlap { capability: string; requirement: string; changes: DeltaTouch[] }

export function deltaOverlaps(files: SourceFile[]): DeltaOverlap[] {
  const groups = new Map<string, DeltaOverlap>();
  for (const file of files) {
    const match = file.path.match(/^openspec\/changes\/(?!archive\/)([^/]+)\/specs\/(.+)\/spec\.md$/u);
    if (!match) continue;
    const [, id, capability] = match;
    const doc = parseSpec(file.source, file.path);
    const touch = (requirement: string, operation: string) => {
      const key = JSON.stringify([capability, requirement]);
      const group = groups.get(key) ?? { capability, requirement, changes: [] };
      if (!group.changes.some(change => change.id === id)) group.changes.push({ id, path: file.path, operation });
      groups.set(key, group);
    };
    for (const requirement of doc.requirements) {
      if (requirement.operation !== 'BASE' && requirement.canonical) touch(requirement.name, requirement.operation);
    }
    for (const rename of doc.renames) {
      touch(rename.from, 'RENAMED');
      touch(rename.to, 'RENAMED');
    }
  }
  return [...groups.values()].filter(group => group.changes.length > 1);
}

export function workPacket(context: { head: string | null; branch: string }, files: SourceFile[]) {
  const digest = (source: string) => createHash('sha256').update(source, 'utf8').digest('hex');
  const snapshots: PacketFile[] = [...files].sort((left, right) => left.path.localeCompare(right.path, 'en'))
    .map(({ path, source }) => ({ path, source, revision: digest(source) }));
  const id = digest(JSON.stringify(snapshots.map(({ path, revision }) => [path, revision])));
  return { id: `sha256:${id}`, gitHead: context.head, branch: context.branch, files: snapshots };
}
